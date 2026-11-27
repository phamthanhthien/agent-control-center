import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  asText,
  fillTimes,
  isRecord,
  onlyTemporary,
  lastTs,
  parseJson,
  skip,
  ACTIVE_MS,
  type ImportedSession,
  type ReaderContext,
  type Step,
} from './common.js';

/*
 * kiro-cli keeps one conversation as two files in `~/.kiro/sessions/cli/`:
 *   <uuid>.json   { session_id, cwd, created_at, updated_at, title, session_created_reason, session_state }
 *   <uuid>.jsonl  one line per message: { kind: Prompt | AssistantMessage | ToolResults, data: { message_id, content[], meta? } }
 * Only a Prompt carries a time (`meta.timestamp`, seconds). Assistant text, tool uses (`toolUse`: toolUseId, name, input)
 * and tool results (`toolResult`: toolUseId, content[], status) have none, so their times are spread between the prompts.
 * The older kiro-cli SQLite store (`data.sqlite3`, tables `conversations` and `conversations_v2`) is empty on a machine that
 * has only used the file store; it is not read.
 */

interface CliMeta {
  session_id?: string;
  cwd?: string;
  created_at?: string;
  updated_at?: string;
  title?: string;
  session_state?: { conversation_metadata?: { user_turn_metadatas?: { model?: string }[] }; agent_name?: string };
}

function contentText(items: unknown): string {
  if (!Array.isArray(items)) return '';
  const out: string[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    if (item.kind === 'text' && typeof item.data === 'string') out.push(item.data);
    else if (item.kind === 'json') out.push(asText(item.data));
  }
  return out.join('\n');
}

/** Turn the lines of one `.jsonl` into steps. Exported for tests. */
export function stepsFromKiroCli(lines: string[]): Step[] {
  const steps: Step[] = [];
  const tools = new Map<string, Extract<Step, { kind: 'tool' }>>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = parseJson<{ kind?: string; data?: Record<string, unknown> }>(line);
    if (!entry || !isRecord(entry.data)) continue;
    const data = entry.data;
    if (entry.kind === 'Prompt') {
      const text = contentText(data.content);
      const meta = isRecord(data.meta) ? data.meta : {};
      const seconds = typeof meta.timestamp === 'number' ? meta.timestamp : null;
      if (text.trim()) steps.push({ kind: 'prompt', ts: seconds === null ? null : seconds * 1000, text });
    } else if (entry.kind === 'AssistantMessage' && Array.isArray(data.content)) {
      for (const item of data.content) {
        if (!isRecord(item)) continue;
        if (item.kind === 'text' && typeof item.data === 'string' && item.data.trim()) steps.push({ kind: 'reply', ts: null, text: item.data });
        else if (item.kind === 'toolUse' && isRecord(item.data)) {
          const tool: Extract<Step, { kind: 'tool' }> = {
            kind: 'tool',
            ts: null,
            id: String(item.data.toolUseId ?? `tool-${steps.length}`),
            name: String(item.data.name ?? 'unknown'),
            input: item.data.input,
          };
          tools.set(tool.id, tool);
          steps.push(tool);
        }
      }
    } else if (entry.kind === 'ToolResults' && Array.isArray(data.content)) {
      for (const item of data.content) {
        if (!isRecord(item) || item.kind !== 'toolResult' || !isRecord(item.data)) continue;
        const tool = tools.get(String(item.data.toolUseId));
        if (!tool) continue;
        tool.output = contentText(item.data.content);
        tool.ok = item.data.status !== 'error';
      }
    }
  }
  return steps;
}

export function* readKiroCli(context: ReaderContext): Generator<ImportedSession> {
  const dir = path.join(context.paths.kiroSessions, 'cli');
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const base = path.join(dir, name.slice(0, -'.json'.length));
    context.stats.found += 1;
    try {
      const meta = parseJson<CliMeta>(readFileSync(`${base}.json`, 'utf8'));
      if (!meta?.session_id || !existsSync(`${base}.jsonl`)) {
        skip(context.stats, 'no conversation');
        continue;
      }
      if (context.known('kiro', meta.session_id)) {
        continue;
      }
      const started = Date.parse(meta.created_at ?? '');
      const ended = Date.parse(meta.updated_at ?? meta.created_at ?? '');
      if (Number.isNaN(started)) {
        skip(context.stats, 'no start time');
        continue;
      }
      if (context.now - ended < ACTIVE_MS || existsSync(`${base}.lock`)) {
        skip(context.stats, 'still running');
        continue;
      }
      if (context.since !== undefined && ended < context.since) {
        skip(context.stats, 'before --since');
        continue;
      }
      if (onlyTemporary(context, [meta.cwd])) {
        skip(context.stats, 'temporary folder');
        continue;
      }
      const steps = stepsFromKiroCli(readFileSync(`${base}.jsonl`, 'utf8').split('\n'));
      if (!steps.some((step) => step.kind === 'prompt')) {
        skip(context.stats, 'no prompt');
        continue;
      }
      fillTimes(steps, started, ended);
      const model = meta.session_state?.conversation_metadata?.user_turn_metadatas?.find((turn) => turn.model)?.model;
      yield {
        source: 'kiro',
        target: 'kiro',
        surface: 'cli',
        nativeId: meta.session_id,
        title: meta.title,
        paths: meta.cwd ? [meta.cwd] : [],
        model,
        mode: meta.session_state?.agent_name,
        startedMs: started,
        endedMs: Math.max(ended, lastTs(steps, started)),
        steps,
      };
    } catch (error) {
      context.stats.errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
