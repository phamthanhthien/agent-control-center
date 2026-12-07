import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { toPosix } from '@acc/core';
import {
  ACTIVE_MS,
  asText,
  fillTimes,
  isRecord,
  lastTs,
  onlyTemporary,
  parseJson,
  skip,
  type ImportedSession,
  type ReaderContext,
  type Step,
  type TokenUsage,
  hasUsage,
} from './common.js';

/*
 * Claude Code keeps one JSONL per session at `<claude dir>/projects/<encoded cwd>/<session id>.jsonl`
 * (`$CLAUDE_CONFIG_DIR`, else `~/.claude`). One JSON object per line, with a top-level `type`:
 *   user / assistant   { uuid, parentUuid, sessionId, timestamp (ISO), cwd, gitBranch, isSidechain, isMeta,
 *                        message: { role, model?, content: string | block[] } }
 *   summary            { summary, leafUuid }   (no timestamp)
 *   file-history-snapshot, queue-operation, system, ...  (not read)
 * Blocks: `text`, `thinking`, `tool_use` { id, name, input }, `tool_result` { tool_use_id, content, is_error }. A
 * tool_result arrives in a later `user` line. Timestamps are not always in file order.
 * Sub-agents: each run is its own file with `isSidechain: true`, an `agentId` and the parent's `sessionId`, at
 * `<project>/agent-<agentId>.jsonl` (older Claude Code) or `<project>/<sessionId>/subagents/agent-<agentId>.jsonl`
 * (newer; an optional `agent-<agentId>.meta.json` next to it holds `agentType`). The parent names the run in a `Task`
 * tool_use (`subagent_type`, `description`) whose result line carries `toolUseResult.agentId`. Each run is imported as
 * its own session linked to the parent by native id.
 * Usage: `message.usage` { input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens } on every
 * assistant line. One API message is written as several lines (one per content block) with the same `message.id`, so
 * usage is counted once per `message.id`.
 * Sources: https://github.com/kvsankar/agent-history/blob/master/docs/claude-format.md (reverse-engineered, Claude
 * Code has no public spec for this file). The parser skips every line type and field it does not know.
 */

type ToolStep = Extract<Step, { kind: 'tool' }>;

/** Wrapper texts Claude Code stores as `user` lines that the person did not type. */
const NOT_A_PROMPT = [/^<command-(?:name|message|args)>/, /^<local-command-/, /^Caveat: The messages below were generated/, /^<system-reminder>/];

function blockText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const out: string[] = [];
  for (const block of content) {
    if (typeof block === 'string') out.push(block);
    else if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') out.push(block.text);
    else if (isRecord(block) && block.type !== 'image' && block.type !== 'tool_reference' && typeof block.text === 'string') out.push(block.text);
  }
  return out.join('\n');
}

export interface ParsedClaude {
  steps: Step[];
  /** Usage summed over the distinct API messages of the file. Absent when no line carries usage. */
  usage?: TokenUsage;
  /** `agentId` of every sub-agent run this file names, with the label the parent's Task call gave it. */
  agentLabels: Map<string, string>;
  /** `agentId` found on the lines (a sub-agent file). */
  agentId?: string;
  /** `sessionId` found on the lines. For a sub-agent file this is the parent. */
  sessionId?: string;
  cwds: string[];
  model?: string;
  title?: string;
  startedMs: number | null;
  endedMs: number | null;
}

export interface ParseClaudeOptions {
  /** Keep `thinking` blocks as `thought` steps. */
  withThinking?: boolean;
  /** The file is a sub-agent run: its lines are sidechain lines and are the content. */
  subagent?: boolean;
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function usageOf(raw: unknown): TokenUsage | undefined {
  if (!isRecord(raw)) return undefined;
  const usage: TokenUsage = {};
  const input = numberOf(raw.input_tokens);
  const output = numberOf(raw.output_tokens);
  const read = numberOf(raw.cache_read_input_tokens);
  const write = numberOf(raw.cache_creation_input_tokens);
  if (input !== undefined) usage.input = input;
  if (output !== undefined) usage.output = output;
  if (read !== undefined) usage.cacheRead = read;
  if (write !== undefined) usage.cacheWrite = write;
  return hasUsage(usage) ? usage : undefined;
}

/** Keep the larger count per field: streamed lines of one message repeat the usage, growing to the final numbers. */
function mergeMax(a: TokenUsage | undefined, b: TokenUsage): TokenUsage {
  const out: TokenUsage = { ...a };
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning'] as const) {
    const value = b[key];
    if (value !== undefined) out[key] = Math.max(out[key] ?? 0, value);
  }
  return out;
}

/** Add `b` to `a`, field by field; a field neither side has stays absent. */
export function addUsage(a: TokenUsage | undefined, b: TokenUsage): TokenUsage {
  const out: TokenUsage = { ...a };
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning'] as const) {
    const value = b[key];
    if (value !== undefined) out[key] = (out[key] ?? 0) + value;
  }
  return out;
}

/** Turn the lines of one session file into steps. Exported for tests. Never throws on a bad line. */
export function parseClaudeLines(lines: string[], options: ParseClaudeOptions = {}): ParsedClaude {
  const steps: Step[] = [];
  const messages = new Map<string, { usage: TokenUsage; step?: Extract<Step, { kind: 'reply' | 'tool' }> }>();
  const agentLabels = new Map<string, string>();
  const taskLabels = new Map<string, string>();
  let agentId: string | undefined;
  let sessionId: string | undefined;
  const tools = new Map<string, ToolStep>();
  const cwdCount = new Map<string, number>();
  let model: string | undefined;
  let summary: string | undefined;
  let named: string | undefined;
  let startedMs: number | null = null;
  let endedMs: number | null = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = parseJson<Record<string, unknown>>(line);
    if (!isRecord(entry)) continue;
    const type = entry.type;
    if (type === 'summary') {
      if (summary === undefined && typeof entry.summary === 'string' && entry.summary.trim()) summary = entry.summary.trim();
      continue;
    }
    if (type === 'custom-title' || type === 'ai-title') {
      const title = entry.customTitle ?? entry.aiTitle ?? entry.title;
      if (typeof title === 'string' && title.trim() && (type === 'custom-title' || named === undefined)) named = title.trim();
      continue;
    }
    if (type !== 'user' && type !== 'assistant') continue;
    if (entry.isSidechain === true && options.subagent !== true) continue;
    if (typeof entry.agentId === 'string' && entry.agentId) agentId ??= entry.agentId;
    if (typeof entry.sessionId === 'string' && entry.sessionId) sessionId ??= entry.sessionId;
    const message = entry.message;
    if (!isRecord(message)) continue;
    const parsedTs = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN;
    const ts = Number.isNaN(parsedTs) ? null : parsedTs;
    if (ts !== null) {
      startedMs = startedMs === null ? ts : Math.min(startedMs, ts);
      endedMs = endedMs === null ? ts : Math.max(endedMs, ts);
    }
    if (typeof entry.cwd === 'string' && entry.cwd) cwdCount.set(entry.cwd, (cwdCount.get(entry.cwd) ?? 0) + 1);
    const content = message.content;
    if (type === 'user') {
      if (entry.isMeta === true || entry.isCompactSummary === true) continue;
      if (isRecord(entry.toolUseResult) && typeof entry.toolUseResult.agentId === 'string' && Array.isArray(content)) {
        for (const block of content) {
          const label = isRecord(block) && block.type === 'tool_result' ? taskLabels.get(String(block.tool_use_id)) : undefined;
          if (label) agentLabels.set(entry.toolUseResult.agentId, label);
        }
      }
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!isRecord(block) || block.type !== 'tool_result') continue;
          const tool = tools.get(String(block.tool_use_id));
          if (!tool) continue;
          tool.output = blockText(block.content);
          tool.ok = block.is_error !== true;
        }
      }
      const hasResult = Array.isArray(content) && content.some((block) => isRecord(block) && block.type === 'tool_result');
      const text = blockText(content).trim();
      if (hasResult && !text) continue;
      if (text && !NOT_A_PROMPT.some((pattern) => pattern.test(text))) steps.push({ kind: 'prompt', ts, text });
      continue;
    }
    if (typeof message.model === 'string' && message.model && message.model !== '<synthetic>') model = message.model;
    const usage = usageOf(message.usage);
    const messageKey = typeof message.id === 'string' && message.id ? message.id : typeof entry.requestId === 'string' ? entry.requestId : undefined;
    let slot: { usage: TokenUsage; step?: Extract<Step, { kind: 'reply' | 'tool' }> } | undefined;
    if (usage) {
      const key = messageKey ?? `line-${steps.length}-${messages.size}`;
      slot = messages.get(key);
      if (slot) slot.usage = mergeMax(slot.usage, usage);
      else {
        slot = { usage };
        messages.set(key, slot);
      }
    }
    // The first reply or tool step of an API message carries its usage.
    const keep = <T extends Extract<Step, { kind: 'reply' | 'tool' }>>(step: T): T => {
      if (slot && !slot.step) slot.step = step;
      steps.push(step);
      return step;
    };
    if (typeof content === 'string') {
      if (content.trim()) keep({ kind: 'reply', ts, text: content });
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!isRecord(block)) continue;
      if (block.type === 'thinking' && options.withThinking && typeof block.thinking === 'string' && block.thinking.trim())
        steps.push({ kind: 'thought', ts, text: block.thinking });
      else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) keep({ kind: 'reply', ts, text: block.text });
      else if (block.type === 'tool_use') {
        const tool: ToolStep = {
          kind: 'tool',
          ts,
          id: String(block.id ?? `tool-${steps.length}`),
          name: String(block.name ?? 'unknown'),
          input: block.input,
        };
        tools.set(tool.id, tool);
        keep(tool);
        if ((block.name === 'Task' || block.name === 'Agent') && isRecord(block.input)) {
          const label = [block.input.subagent_type, block.input.description].filter((part) => typeof part === 'string' && part).join(': ');
          if (label) taskLabels.set(tool.id, label);
        }
      }
    }
  }
  let total: TokenUsage | undefined;
  for (const slot of messages.values()) {
    total = addUsage(total, slot.usage);
    if (slot.step) slot.step.usage = slot.usage;
  }
  // The folder most lines were written in first; a session that moved folders still lists the others.
  const cwds = [...cwdCount.entries()].sort((a, b) => b[1] - a[1]).map(([cwd]) => cwd);
  const firstPrompt = steps.find((step) => step.kind === 'prompt');
  const title = named ?? summary ?? (firstPrompt ? firstPrompt.text.replace(/\s+/g, ' ').trim().slice(0, 100) : undefined);
  return { steps, cwds, model, title, startedMs, endedMs, usage: total, agentLabels, agentId, sessionId };
}

interface ChildFile {
  file: string;
  agentId: string;
  /** Parent session id, from the folder layout when it says so. */
  parentId?: string;
}

/** The `sessionId` on the first lines of a file, read from its head only. */
function headSessionId(file: string): string | undefined {
  try {
    const head = readFileSync(file, { encoding: 'utf8', flag: 'r' }).slice(0, 65_536);
    for (const line of head.split('\n')) {
      const entry = line.trim() ? parseJson<Record<string, unknown>>(line) : undefined;
      if (isRecord(entry) && typeof entry.sessionId === 'string' && entry.sessionId) return entry.sessionId;
    }
  } catch {
    // Unreadable: the file is reported when it is parsed.
  }
  return undefined;
}

function agentFiles(dir: string, parentId?: string): ChildFile[] {
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith('agent-') && name.endsWith('.jsonl'))
    .map((name) => ({ file: path.join(dir, name), agentId: name.slice('agent-'.length, -'.jsonl'.length), parentId }));
}

/** Label of a sub-agent run from `agent-<id>.meta.json` (newer Claude Code), when there is one. */
function metaLabel(file: string): string | undefined {
  const meta = file.replace(/\.jsonl$/, '.meta.json');
  if (!existsSync(meta)) return undefined;
  try {
    const value = parseJson<Record<string, unknown>>(readFileSync(meta, 'utf8'));
    const parts = [value?.agentType, value?.description].filter((part): part is string => typeof part === 'string' && part.trim() !== '');
    return parts.length > 0 ? parts.join(': ') : undefined;
  } catch {
    return undefined;
  }
}

export function* readClaudeCode(context: ReaderContext): Generator<ImportedSession> {
  const root = context.paths.claudeProjects;
  if (!existsSync(root)) return;
  let folders: string[];
  try {
    folders = readdirSync(root).sort();
  } catch {
    return;
  }
  const options: ParseClaudeOptions = { withThinking: context.withThinking };
  for (const folder of folders) {
    const dir = path.join(root, folder);
    let names: string[];
    try {
      if (!statSync(dir).isDirectory()) continue;
      names = readdirSync(dir).sort();
    } catch {
      continue;
    }
    // Sub-agent runs of this project folder, by parent session id ('' when the parent is only known from the file).
    const children = new Map<string, ChildFile[]>();
    const addChild = (child: ChildFile): void => {
      const parentId = child.parentId ?? headSessionId(child.file) ?? '';
      children.set(parentId, [...(children.get(parentId) ?? []), { ...child, parentId }]);
    };
    for (const child of agentFiles(dir)) addChild(child);
    for (const name of names) {
      const sub = path.join(dir, name, 'subagents');
      if (!name.endsWith('.jsonl') && existsSync(sub)) for (const child of agentFiles(sub, name)) addChild(child);
    }
    const labelsOf = new Map<string, Map<string, string>>();
    const parentLabels = (parentId: string): Map<string, string> => {
      let labels = labelsOf.get(parentId);
      if (!labels) {
        labels = new Map();
        const file = path.join(dir, `${parentId}.jsonl`);
        try {
          if (existsSync(file)) labels = parseClaudeLines(readFileSync(file, 'utf8').split('\n'), {}).agentLabels;
        } catch {
          // No labels: the runs are called "sub-agent".
        }
        labelsOf.set(parentId, labels);
      }
      return labels;
    };

    for (const name of names) {
      if (!name.endsWith('.jsonl') || name.startsWith('agent-')) continue;
      const file = path.join(dir, name);
      const nativeId = name.slice(0, -'.jsonl'.length);
      context.stats.found += 1;
      try {
        const known = context.known('claude-code', nativeId);
        if (known && !context.needsUsage('claude-code', nativeId)) continue;
        const parsed = parseClaudeLines(readFileSync(file, 'utf8').split('\n'), options);
        labelsOf.set(nativeId, parsed.agentLabels);
        if (known) {
          // Imported before usage was read: only the totals are added.
          if (parsed.startedMs !== null && parsed.endedMs !== null)
            yield {
              source: 'claude',
              target: 'claude-code',
              surface: 'cli',
              nativeId,
              paths: [],
              startedMs: parsed.startedMs,
              endedMs: parsed.endedMs,
              steps: [],
              usage: parsed.usage,
              usageOnly: true,
            };
          continue;
        }
        const session = accept(context, parsed, nativeId);
        if (session) yield session;
      } catch (error) {
        context.stats.errors.push(`${name}: ${error instanceof Error ? error.message : asText(error)}`);
      }
    }

    for (const [parentId, files] of children) {
      for (const child of files) {
        const name = path.basename(child.file);
        const nativeId = `${parentId || 'unknown'}:${child.agentId}`;
        context.stats.found += 1;
        try {
          const known = context.known('claude-code', nativeId);
          if (known && !context.needsUsage('claude-code', nativeId)) continue;
          const parsed = parseClaudeLines(readFileSync(child.file, 'utf8').split('\n'), { ...options, subagent: true });
          const label = metaLabel(child.file) ?? (parentId ? parentLabels(parentId).get(child.agentId) : undefined) ?? 'sub-agent';
          if (known) {
            if (parsed.startedMs !== null && parsed.endedMs !== null)
              yield {
                source: 'claude',
                target: 'claude-code',
                surface: 'cli',
                nativeId,
                paths: [],
                startedMs: parsed.startedMs,
                endedMs: parsed.endedMs,
                steps: [],
                usage: parsed.usage,
                usageOnly: true,
              };
            continue;
          }
          const session = accept(context, parsed, nativeId, { parentNativeId: parentId || undefined, subagentLabel: label });
          if (session) yield session;
        } catch (error) {
          context.stats.errors.push(`${name}: ${error instanceof Error ? error.message : asText(error)}`);
        }
      }
    }
  }
}

/** Apply the skip rules and build the session. Null (counted in the stats) when it is not to be imported. */
function accept(
  context: ReaderContext,
  parsed: ParsedClaude,
  nativeId: string,
  link: Pick<ImportedSession, 'parentNativeId' | 'subagentLabel'> = {}
): ImportedSession | null {
  if (parsed.startedMs === null || parsed.endedMs === null) {
    skip(context.stats, parsed.steps.length === 0 ? 'no conversation' : 'no start time');
    return null;
  }
  if (context.now - parsed.endedMs < ACTIVE_MS) {
    skip(context.stats, 'still running');
    return null;
  }
  if (context.since !== undefined && parsed.endedMs < context.since) {
    skip(context.stats, 'before --since');
    return null;
  }
  if (onlyTemporary(context, parsed.cwds)) {
    skip(context.stats, 'temporary folder');
    return null;
  }
  if (!parsed.steps.some((step) => step.kind === 'prompt')) {
    skip(context.stats, 'no prompt');
    return null;
  }
  fillTimes(parsed.steps, parsed.startedMs, parsed.endedMs);
  return {
    source: 'claude',
    target: 'claude-code',
    surface: 'cli',
    nativeId,
    title: parsed.title,
    paths: parsed.cwds.map(toPosix),
    model: parsed.model,
    startedMs: parsed.startedMs,
    endedMs: Math.max(parsed.endedMs, lastTs(parsed.steps, parsed.startedMs)),
    steps: parsed.steps,
    usage: parsed.usage,
    ...link,
  };
}
