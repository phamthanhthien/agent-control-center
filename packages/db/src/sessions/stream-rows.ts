import type { AccDatabase } from '../client.js';
import { readSessionContent } from './content.js';
import { listSessionEventsAfter, listSessionFiles, type AgentEventRow } from './sessions.js';

/* Timeline rows of a session's events, shared by the web app (direct mode, live stream) and the local server
 * (GET /api/v1/sessions/:id/events), so both modes return the same values. */

export type TimelineKind = 'tool' | 'mcp' | 'file' | 'shell' | 'sub' | 'compact' | 'watchdog';

export interface TimelineEvent {
  highlighted?: boolean;
  seq: number;
  kind: TimelineKind;
  at: string;
  name: string;
  detail: string;
  ok: boolean | null;
  running: boolean;
  ms: number | null;
  path: string | null;
  op: string | null;
  added: number | null;
  removed: number | null;
  locked: boolean;
  managed: boolean;
  calls: number | null;
  files: number | null;
  pct: number | null;
  /** Tool use id from the hook payload; null on tools that send none (Kiro). Ties a shell row to its tool call. */
  useId: string | null;
  /** Turn key from the hook payload, when the tool sends one. */
  turn: string | null;
  /** Session content of the call (already redacted when it was recorded). Null when content is off or not recorded. */
  content: EventContent | null;
}

/** PRIVACY: this text comes from `~/.acc/content/` and stays on this machine. It is never sent anywhere. */
export interface EventContent {
  input: string | null;
  output: string | null;
  command: string | null;
  files: ContentFile[];
}

export interface ContentFile {
  path: string;
  op: string;
  added: number;
  removed: number;
  diff: string | null;
  redacted: boolean;
}

/** A turn or reply event of the live stream. The client store folds it into its turns the same way the page does. */
export interface StreamTurn {
  type: 'turn.start' | 'turn.stop' | 'turn.error' | 'agent.reply' | 'agent.thought';
  at: string;
  /** Turn key from the hook payload, when there is one. */
  key: string | null;
  /** Prompt, reply or thought text from the stored content (already redacted). Null when content is off. */
  text: string | null;
  /** The agent and model of a `turn.start`, for a session with several agents. */
  agent?: string | null;
  model?: string | null;
  /** A reply or thought the agent still writes: `text` is what it has so far, and the same seq is sent again as it grows. */
  running?: boolean;
}

/** One new event for the live stream: a timeline row, or a turn event in `turn`. */
export interface StreamRow {
  seq: number;
  row: TimelineEvent | null;
  turn?: StreamTurn;
}

export function parseMeta(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** `git commit` from a shell.exec meta; null when the hook stored no program. */
export const shellName = (meta: Record<string, unknown>): string | null => [str(meta.program), str(meta.sub)].filter(Boolean).join(' ') || null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export const KIND: Record<string, TimelineKind> = {
  'tool.call': 'tool',
  'tool.failed': 'tool',
  'mcp.call': 'mcp',
  'file.edit': 'file',
  'shell.exec': 'shell',
  'subagent.stop': 'sub',
  'context.compact': 'compact',
  'watchdog.action': 'watchdog',
};

/** One timeline row from a tool, MCP, file, shell, subagent or compact event. The page and the live stream share it. */
export function timelineEvent(e: AgentEventRow, meta: Record<string, unknown>): TimelineEvent {
  const kind = KIND[e.type] as TimelineKind;
  const sub = meta.subagent && typeof meta.subagent === 'object' ? (meta.subagent as Record<string, unknown>) : {};
  const name =
    kind === 'shell'
      ? (shellName(meta) ?? e.tool ?? 'shell')
      : kind === 'mcp'
        ? [str(meta.server), e.tool].filter(Boolean).join('.')
        : kind === 'sub'
          ? (str(sub.type) ?? 'subagent')
          : kind === 'watchdog'
            ? (str(meta.action) ?? 'action')
            : (e.tool ?? e.type);
  return {
    seq: e.seq,
    kind,
    at: e.ts,
    name,
    // A watchdog row names the detector (loop.same-failure), never any text of the session.
    detail: kind === 'mcp' ? (e.tool ?? '') : kind === 'watchdog' ? (str(meta.reason) ?? '') : '',
    ok: e.type === 'tool.failed' ? false : e.ok,
    // A tool call that an ACP session started and has not finished yet; the end updates the same row.
    running: e.type === 'tool.call' && e.ok === null && meta.running === true,
    ms: e.durationMs,
    path: e.path,
    op: str(meta.op),
    added: num(meta.added),
    removed: num(meta.removed),
    locked: false,
    managed: false,
    calls: num(sub.toolCalls),
    files: num(sub.files),
    pct: num(meta.pct),
    useId: str(meta.useId),
    turn: str(meta.turn),
    content: null,
  };
}

/** Applies one stored content record (not a prompt or reply) to the call row it belongs to. */
export function applyCallContent(
  tl: TimelineEvent,
  record: {
    input?: string | null;
    output?: string | null;
    command?: string | null;
    files?: { path: string; op: string; added: number; removed: number; diff?: string | null; redacted?: boolean }[];
  }
) {
  const files: ContentFile[] = (record.files ?? []).map((f) => ({
    path: f.path,
    op: f.op,
    added: f.added,
    removed: f.removed,
    diff: f.diff ?? null,
    redacted: f.redacted === true,
  }));
  const prev = tl.content;
  tl.content = {
    input: record.input ?? prev?.input ?? null,
    output: record.output ?? prev?.output ?? null,
    command: record.command ?? prev?.command ?? null,
    files: [...(prev?.files ?? []), ...files],
  };
}

/** The tool call and its file edits share one hook payload: show each diff on its own file row. */
export function spreadFileDiffs(events: TimelineEvent[]) {
  for (const tl of events) {
    if (tl.kind === 'file' || !tl.content?.files.length) continue;
    const rest: ContentFile[] = [];
    for (const f of tl.content.files) {
      const row = events.find((x) => x.kind === 'file' && !x.content && x.path && (f.path === x.path || f.path.endsWith(`/${x.path}`)));
      if (row) row.content = { input: null, output: null, command: null, files: [f] };
      else rest.push(f);
    }
    tl.content.files = rest;
  }
}

const STRUCTURAL = new Set(['turn.start', 'turn.stop', 'turn.error', 'agent.reply', 'agent.thought']);

/** Events of one session after `after`, shaped like the timeline rows, with their stored content. */
export async function buildStreamRows(db: AccDatabase, accHome: string, id: string, events: AgentEventRow[]): Promise<StreamRow[]> {
  const rows: StreamRow[] = [];
  const tl: TimelineEvent[] = [];
  const byId = new Map<string, TimelineEvent>();
  const structural = new Map<string, StreamTurn>();
  for (const e of events) {
    if (STRUCTURAL.has(e.type)) {
      const meta = parseMeta(e.metaJson);
      const turn: StreamTurn = { type: e.type as StreamTurn['type'], at: e.ts, key: str(meta.turn), text: null };
      if (e.type === 'turn.start') {
        turn.agent = e.agentId ?? str(meta.agent);
        turn.model = str(meta.model);
      }
      if ((e.type === 'agent.reply' || e.type === 'agent.thought') && meta.streaming === true) {
        turn.running = true;
        turn.text = str(meta.partial);
      }
      rows.push({ seq: e.seq, row: null, turn });
      structural.set(e.id, turn);
    } else if (KIND[e.type]) {
      const row = timelineEvent(e, parseMeta(e.metaJson));
      rows.push({ seq: e.seq, row });
      tl.push(row);
      byId.set(e.id, row);
    }
  }
  if (structural.size > 0) {
    for (const record of readSessionContent(db, accHome, id, { eventIds: new Set(structural.keys()) })) {
      const turn = record.eid ? structural.get(record.eid) : undefined;
      if (turn && !turn.running && record.text && (record.kind === 'prompt' || record.kind === 'reply' || record.kind === 'thought'))
        turn.text = turn.text ? `${turn.text}\n\n${record.text}` : record.text;
    }
  }
  if (tl.length > 0) {
    const ids = new Set(byId.keys());
    for (const record of readSessionContent(db, accHome, id, { eventIds: ids })) {
      const row = record.eid ? byId.get(record.eid) : undefined;
      if (row && record.kind !== 'prompt' && record.kind !== 'reply' && record.kind !== 'thought') applyCallContent(row, record);
    }
    spreadFileDiffs(tl);
    const files = await listSessionFiles(db, id);
    const locked = new Set(files.filter((f) => f.locked).map((f) => f.path));
    const managed = new Set(files.filter((f) => f.managed).map((f) => f.path));
    for (const row of tl)
      if (row.kind === 'file' && row.path) Object.assign(row, { locked: locked.has(row.path), managed: managed.has(row.path) && !locked.has(row.path) });
  }
  return rows;
}

export const STREAM_PAGE_LIMIT = 1000;

export interface SessionEventsPage {
  rows: StreamRow[];
  /** Seq of the last event read (the `after` cursor of the next page); `after` itself when there was none. */
  last: number;
  /** True when the page is full, so a next page may exist. */
  more: boolean;
}

/** One bounded page of a session's events after `after`. */
export async function readSessionEventsPage(db: AccDatabase, accHome: string, id: string, after: number, limit = 500): Promise<SessionEventsPage> {
  const size = Math.max(1, Math.min(STREAM_PAGE_LIMIT, Math.floor(limit)));
  const events = await listSessionEventsAfter(db, id, after, size);
  if (events.length === 0) return { rows: [], last: after, more: false };
  return { rows: await buildStreamRows(db, accHome, id, events), last: events[events.length - 1]!.seq, more: events.length >= size };
}
