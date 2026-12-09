import type { AcpToolStep } from '@acc/db';
import { commandOf, pathsOf, type ToolInfo } from './policy.js';

/** The parts of a `session/update` that ACC reads. The SDK type is wider; anything not listed here is ignored. */
export interface UpdateLike {
  sessionUpdate: string;
  content?: unknown;
  toolCallId?: string;
  title?: string | null;
  kind?: string | null;
  status?: string | null;
  name?: string | null;
  locations?: { path: string }[] | null;
  rawInput?: unknown;
  rawOutput?: unknown;
  entries?: { content: string; status?: string; priority?: string }[];
  /** `usage_update`: tokens in the context window, its size, and the running cost when the agent reports it. */
  used?: number;
  size?: number;
  cost?: { amount?: number; currency?: string } | null;
  _meta?: { [key: string]: unknown } | null;
}

/** Longest wait between two saves of a streaming reply to the database. The live view reads the saved text, so this is also its refresh rate. */
export const PARTIAL_MS = 250;

/** What the mapper writes to. `AcpRecorder` implements it; the tests use a list. */
export interface Sink {
  reply(text: string, now: number): void;
  thought(text: string, now: number): void;
  /**
   * The text of the reply or thought so far, while the agent still streams it. Sent at most once per `partialMs` (250 ms). The final text
   * still arrives through `reply` / `thought`, which then closes the row the partials opened. Optional: a sink that wants only
   * finished messages can skip it.
   */
  partial?(kind: 'reply' | 'thought', text: string, now: number): void;
  /** A tool call began and has not ended: show it as running. Optional, so a sink that only wants finished calls can skip it. */
  toolStart?(step: Pick<AcpToolStep, 'id' | 'name' | 'kind'>, now: number): void;
  tool(step: AcpToolStep, now: number): void;
  /** The agent's context window fill and, when it reports one, the running cost of the session. */
  usage?(update: { used: number; size: number; cost?: { amount: number; currency: string } | null }): void;
}

interface Call {
  id: string;
  name: string;
  title: string;
  kind: string;
  status: string;
  rawInput: unknown;
  rawOutput: unknown;
  content: unknown[];
  locations: { path: string }[];
  startedAt: number;
  recorded: boolean;
  started: boolean;
}

function textOfContent(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  const out: string[] = [];
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue;
    const item = block as { type?: string; content?: { type?: string; text?: string } };
    if (item.type === 'content' && item.content?.type === 'text' && typeof item.content.text === 'string') out.push(item.content.text);
  }
  return out;
}

function diffsOf(content: unknown): { path: string; oldText?: string | null; newText: string }[] {
  if (!Array.isArray(content)) return [];
  const out: { path: string; oldText?: string | null; newText: string }[] = [];
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue;
    const item = block as { type?: string; path?: string; oldText?: string | null; newText?: string };
    if (item.type === 'diff' && typeof item.path === 'string' && typeof item.newText === 'string')
      out.push({ path: item.path, oldText: item.oldText ?? null, newText: item.newText });
  }
  return out;
}

/**
 * The text of a tool's raw output. Kiro wraps it as `{items: [{Text}]}`, Cursor as `{exitCode, stdout, stderr}`, Hermes as a
 * JSON string such as `{"output": "...", "exit_code": 0}`.
 */
export function outputText(raw: unknown): { text?: string; exitCode?: number } {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') {
    if (raw.trimStart().startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          const record = parsed as Record<string, unknown>;
          if (typeof record.output === 'string' && ('exit_code' in record || 'exitCode' in record)) return outputText(record);
        }
      } catch {
        // Not JSON: it is plain text.
      }
    }
    return { text: raw };
  }
  if (typeof raw !== 'object') return { text: String(raw) };
  const record = raw as Record<string, unknown>;
  if (Array.isArray(record.items)) {
    const parts = record.items.map((item) =>
      typeof item === 'object' && item !== null
        ? ((item as { Text?: unknown; Json?: unknown }).Text ?? JSON.stringify((item as { Json?: unknown }).Json ?? item))
        : String(item)
    );
    return { text: parts.map(String).join('\n') };
  }
  const code = typeof record.exitCode === 'number' ? record.exitCode : typeof record.exit_code === 'number' ? record.exit_code : undefined;
  const stdout = typeof record.stdout === 'string' ? record.stdout : typeof record.output === 'string' ? record.output : undefined;
  const stderr = typeof record.stderr === 'string' ? record.stderr : undefined;
  if (code !== undefined || stdout !== undefined || stderr !== undefined) {
    const body = [stdout, stderr].filter((part) => part && part.length > 0).join('\n');
    return { text: `${code === undefined ? '' : `exit status: ${code}\n`}${body}`, ...(code === undefined ? {} : { exitCode: code }) };
  }
  return { text: JSON.stringify(raw) };
}

/**
 * Turns the stream of `session/update` notifications of one session into recorder calls.
 *
 * - Message and thought chunks are joined into one reply row, not one per token. The text so far goes to `sink.partial` at most
 *   once per `partialMs` (250 ms) (so a viewer sees the reply grow), and the final text is written when something else happens (another
 *   kind of update, or the end of the turn).
 * - A tool call is written as a running row when it starts, and that row is updated in place when it ends (completed or
 *   failed) with its input, output and diffs. One that never ends is written as failed when the turn ends.
 * - A plan is written as a thought, only when it changed.
 * - A `usage_update` goes to the sink as context fill and cost. Everything else (commands list, mode ...) is ignored.
 */
export class UpdateMapper {
  private reply = '';
  private thought = '';
  private lastPlan = '';
  private readonly calls = new Map<string, Call>();
  private lastPartial = Number.NEGATIVE_INFINITY;
  private partialTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly sink: Sink,
    private readonly now: () => number = Date.now,
    private readonly partialMs: number = PARTIAL_MS
  ) {}

  /** Send the text so far, now when the last partial is old enough, else once the window is over. */
  private streamPartial(): void {
    if (!this.sink.partial) return;
    const wait = this.partialMs - (this.now() - this.lastPartial);
    if (wait <= 0) {
      this.emitPartial();
    } else if (!this.partialTimer) {
      this.partialTimer = setTimeout(() => {
        this.partialTimer = null;
        this.emitPartial();
      }, wait);
      this.partialTimer.unref?.();
    }
  }

  private emitPartial(): void {
    if (this.partialTimer) clearTimeout(this.partialTimer);
    this.partialTimer = null;
    this.lastPartial = this.now();
    const at = this.lastPartial;
    if (this.thought) this.sink.partial?.('thought', this.thought, at);
    if (this.reply) this.sink.partial?.('reply', this.reply, at);
  }

  /** What the policy needs to know about a tool call seen earlier. Kiro's permission request carries only the title and input. */
  info(toolCallId: string, fallback?: { title?: string | null; kind?: string | null; rawInput?: unknown; locations?: { path: string }[] | null }): ToolInfo {
    const call = this.calls.get(toolCallId);
    const kind = call?.kind && call.kind !== 'other' ? call.kind : (fallback?.kind ?? call?.kind ?? 'other');
    const rawInput = fallback?.rawInput ?? call?.rawInput;
    const locations = [...(call?.locations ?? []), ...(fallback?.locations ?? [])];
    // Kiro's file tools also carry a `command` field (`create`); only an execute call runs a command line.
    return {
      kind,
      title: fallback?.title ?? call?.title ?? null,
      paths: pathsOf(locations, rawInput),
      command: kind === 'execute' ? commandOf(rawInput) : null,
    };
  }

  /** Write the buffered message and thought text. */
  flush(): void {
    if (this.partialTimer) clearTimeout(this.partialTimer);
    this.partialTimer = null;
    this.lastPartial = Number.NEGATIVE_INFINITY;
    const at = this.now();
    if (this.thought) {
      this.sink.thought(this.thought, at);
      this.thought = '';
    }
    if (this.reply) {
      this.sink.reply(this.reply, at);
      this.reply = '';
    }
  }

  /** The turn is over: flush the text, and write the calls that never ended as failed. */
  endTurn(): void {
    this.flush();
    for (const call of this.calls.values()) if (!call.recorded) this.record(call, false, 'Did not finish before the turn ended.');
    this.calls.clear();
  }

  update(update: UpdateLike): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = this.chunkText(update.content);
        if (this.thought) this.flush();
        this.reply += text;
        this.streamPartial();
        return;
      }
      case 'agent_thought_chunk': {
        const text = this.chunkText(update.content);
        if (this.reply) this.flush();
        this.thought += text;
        this.streamPartial();
        return;
      }
      case 'tool_call':
        this.flush();
        this.toolCall(update);
        return;
      case 'tool_call_update':
        this.flush();
        this.toolUpdate(update);
        return;
      case 'plan': {
        this.flush();
        const lines = (update.entries ?? []).map((entry) => `- [${entry.status ?? 'pending'}] ${entry.content}`);
        const text = lines.length > 0 ? `Plan\n${lines.join('\n')}` : '';
        if (text && text !== this.lastPlan) {
          this.lastPlan = text;
          this.sink.thought(text, this.now());
        }
        return;
      }
      case 'usage_update': {
        // Without both numbers there is nothing to record; the update is ignored.
        if (typeof update.used !== 'number' || typeof update.size !== 'number') return;
        const cost = update.cost;
        const known = cost && typeof cost.amount === 'number' && typeof cost.currency === 'string' ? { amount: cost.amount, currency: cost.currency } : null;
        this.sink.usage?.({ used: update.used, size: update.size, cost: known });
        return;
      }
      default:
        return;
    }
  }

  private chunkText(content: unknown): string {
    if (typeof content !== 'object' || content === null) return '';
    const block = content as { type?: string; text?: string };
    return block.type === 'text' && typeof block.text === 'string' ? block.text : '';
  }

  private toolCall(update: UpdateLike): void {
    if (!update.toolCallId) return;
    const previous = this.calls.get(update.toolCallId);
    const call: Call = previous ?? {
      id: update.toolCallId,
      name: '',
      title: '',
      kind: 'other',
      status: 'pending',
      rawInput: undefined,
      rawOutput: undefined,
      content: [],
      locations: [],
      startedAt: this.now(),
      recorded: false,
      started: false,
    };
    this.calls.set(call.id, call);
    this.merge(call, update);
    this.finishIfDone(call);
  }

  private toolUpdate(update: UpdateLike): void {
    if (!update.toolCallId) return;
    let call = this.calls.get(update.toolCallId);
    if (!call) {
      // An update for a call whose start was missed (a reconnect). Treat it as the start.
      this.toolCall(update);
      return;
    }
    this.merge(call, update);
    call = this.calls.get(update.toolCallId)!;
    this.finishIfDone(call);
  }

  private merge(call: Call, update: UpdateLike): void {
    if (update.title) call.title = update.title;
    if (update.kind) call.kind = update.kind;
    if (update.status) call.status = update.status;
    const meta = update._meta as { kiro?: { toolName?: string } } | null | undefined;
    const name = update.name ?? meta?.kiro?.toolName;
    if (name) call.name = name;
    if (
      update.rawInput !== undefined &&
      !(typeof update.rawInput === 'object' && update.rawInput !== null && Object.keys(update.rawInput).length === 0 && call.rawInput !== undefined)
    )
      call.rawInput = update.rawInput;
    if (update.rawOutput !== undefined) call.rawOutput = update.rawOutput;
    if (Array.isArray(update.content)) call.content = update.content;
    if (Array.isArray(update.locations)) call.locations = update.locations;
  }

  private finishIfDone(call: Call): void {
    if (call.recorded) return;
    if (call.status === 'completed' || call.status === 'failed') this.record(call, call.status === 'completed');
    else this.begin(call);
  }

  /** The call is pending or in progress: write its running row once. */
  private begin(call: Call): void {
    if (call.started || !this.sink.toolStart) return;
    call.started = true;
    this.sink.toolStart({ id: call.id, name: call.name || call.title || call.kind, kind: call.kind }, this.now());
  }

  private record(call: Call, completed: boolean, note?: string): void {
    call.recorded = true;
    const out = outputText(call.rawOutput);
    const text = [...textOfContent(call.content), ...(out.text ? [out.text] : [])].join('\n') || note;
    const command = call.kind === 'execute' ? (commandOf(call.rawInput) ?? undefined) : undefined;
    const diffs = diffsOf(call.content);
    const ok = completed && (out.exitCode === undefined || out.exitCode === 0);
    this.sink.tool(
      {
        id: call.id,
        name: call.name || call.title || call.kind,
        kind: call.kind,
        ok,
        ...(call.rawInput === undefined ? {} : { input: call.rawInput }),
        ...(text === undefined ? {} : { output: text }),
        ...(command ? { command } : {}),
        ...(diffs.length > 0 ? { diffs } : {}),
        durationMs: Math.max(0, this.now() - call.startedAt),
      },
      this.now()
    );
  }
}
