import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ACTIVE_MS, fillTimes, isRecord, onlyTemporary, lastTs, parseJson, skip, type ImportedSession, type ReaderContext, type Step } from './common.js';

/*
 * The Kiro IDE keeps a session as a folder `~/.kiro/sessions/<workspace hash>/<session>/` with
 *   session.json     { id, title, agentMode, workspacePaths[], rootPaths[], createdAt, lastModifiedAt, modelId, ... }
 *   messages.jsonl   one line per record: { id, timestamp (ISO), payload: { type, ... } }
 * Payload types that matter: `user` (content string), `assistant` (operationType Say = reply, Reasoning and Summary are
 * not kept), `tool_call` (toolCallId, toolName, args, status), `tool_result` (toolCallId, content, success).
 * The older Kiro chat (`kiro.kiroagent/workspace-sessions/<base64url folder>/<uuid>.json`) is read too, for the sessions the
 * IDE did not migrate into the layout above (a migrated one has the same uuid and is found by its id). Its file is
 * { sessionId, title, workspaceDirectory, history: [{ message: { role: user|assistant, content } }] }: text only, no tool calls,
 * and no per-message time, so the file's modification time stands for the whole conversation.
 * `session_start`, `agent_note`, `steering_inclusion`, `usage_summary` and the hook, sub-agent and turn markers carry no
 * conversation and are ignored.
 */

interface IdeMeta {
  id?: string;
  title?: string;
  agentMode?: string;
  workspacePaths?: string[];
  rootPaths?: string[];
  createdAt?: string;
  lastModifiedAt?: string;
  modelId?: string;
}

/** Turn the lines of one `messages.jsonl` into steps. Exported for tests. */
export function stepsFromKiroIde(lines: string[]): Step[] {
  const steps: Step[] = [];
  const tools = new Map<string, Extract<Step, { kind: 'tool' }>>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = parseJson<{ timestamp?: string; payload?: Record<string, unknown> }>(line);
    const payload = entry?.payload;
    if (!entry || !isRecord(payload)) continue;
    const ts = entry.timestamp ? Date.parse(entry.timestamp) : Number.NaN;
    const at = Number.isNaN(ts) ? null : ts;
    if (payload.type === 'user' && typeof payload.content === 'string' && payload.content.trim()) steps.push({ kind: 'prompt', ts: at, text: payload.content });
    else if (payload.type === 'assistant' && payload.operationType === 'Say' && typeof payload.content === 'string' && payload.content.trim())
      steps.push({ kind: 'reply', ts: at, text: payload.content });
    else if (payload.type === 'tool_call' && typeof payload.toolName === 'string') {
      const args = isRecord(payload.args) ? { ...payload.args } : payload.args;
      if (isRecord(args)) delete args._meta;
      const id = String(payload.toolCallId ?? `tool-${steps.length}`);
      const tool: Extract<Step, { kind: 'tool' }> = {
        kind: 'tool',
        ts: at,
        id,
        name: payload.toolName,
        input: args,
        ok: payload.status === 'failed' ? false : undefined,
      };
      tools.set(id, tool);
      steps.push(tool);
    } else if (payload.type === 'tool_result') {
      const tool = tools.get(String(payload.toolCallId));
      if (!tool) continue;
      tool.output = typeof payload.content === 'string' ? payload.content : JSON.stringify(payload.content ?? '');
      if (payload.success === false) tool.ok = false;
      else if (tool.ok === undefined) tool.ok = true;
    }
  }
  return steps;
}

interface LegacySession {
  sessionId?: string;
  title?: string;
  workspaceDirectory?: string;
  history?: { message?: { role?: string; content?: unknown } }[];
}

/** Turn the history of an older Kiro chat into steps. Exported for tests. */
export function stepsFromKiroLegacy(history: NonNullable<LegacySession['history']>): Step[] {
  const steps: Step[] = [];
  for (const entry of history) {
    const message = entry.message;
    if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue;
    let text = '';
    if (typeof message.content === 'string') text = message.content;
    else if (Array.isArray(message.content))
      text = message.content
        .map((part) =>
          isRecord(part) && part.type === 'text' && typeof part.text === 'string'
            ? part.text
            : isRecord(part) && part.type === 'mention' && typeof part.text === 'string'
              ? `@${part.text}`
              : ''
        )
        .filter(Boolean)
        .join('\n');
    if (!text.trim()) continue;
    steps.push({ kind: message.role === 'user' ? 'prompt' : 'reply', ts: null, text });
  }
  return steps;
}

function* readKiroLegacy(context: ReaderContext): Generator<ImportedSession> {
  const root = context.paths.kiroLegacySessions;
  if (!existsSync(root)) return;
  for (const folder of readdirSync(root).sort()) {
    const dir = path.join(root, folder);
    let names: string[];
    try {
      names = readdirSync(dir).filter((name) => /^[0-9a-f-]{36}\.json$/.test(name));
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      context.stats.found += 1;
      const id = name.slice(0, -'.json'.length);
      try {
        if (context.known('kiro', id)) continue;
        const file = path.join(dir, name);
        const stamp = statSync(file).mtimeMs;
        if (context.now - stamp < ACTIVE_MS) {
          skip(context.stats, 'still running');
          continue;
        }
        if (context.since !== undefined && stamp < context.since) {
          skip(context.stats, 'before --since');
          continue;
        }
        const data = parseJson<LegacySession>(readFileSync(file, 'utf8'));
        const steps = stepsFromKiroLegacy(data?.history ?? []);
        if (!steps.some((step) => step.kind === 'prompt')) {
          skip(context.stats, 'no prompt');
          continue;
        }
        const cwd = data?.workspaceDirectory || Buffer.from(folder.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        if (onlyTemporary(context, [cwd])) {
          skip(context.stats, 'temporary folder');
          continue;
        }
        fillTimes(steps, stamp, stamp);
        yield {
          source: 'kiro-ide',
          target: 'kiro',
          surface: 'ide',
          nativeId: id,
          title: data?.title,
          paths: cwd ? [cwd] : [],
          startedMs: stamp,
          endedMs: stamp,
          steps,
        };
      } catch (error) {
        context.stats.errors.push(`legacy/${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

export function* readKiroIde(context: ReaderContext): Generator<ImportedSession> {
  yield* readKiroSessions(context);
  yield* readKiroLegacy(context);
}

function* readKiroSessions(context: ReaderContext): Generator<ImportedSession> {
  const root = context.paths.kiroSessions;
  if (!existsSync(root)) return;
  for (const hash of readdirSync(root).sort()) {
    if (hash === 'cli') continue;
    const hashDir = path.join(root, hash);
    try {
      if (!statSync(hashDir).isDirectory()) continue;
    } catch {
      continue;
    }
    for (const name of readdirSync(hashDir).sort()) {
      const dir = path.join(hashDir, name);
      if (!existsSync(path.join(dir, 'session.json'))) continue;
      context.stats.found += 1;
      try {
        const meta = parseJson<IdeMeta>(readFileSync(path.join(dir, 'session.json'), 'utf8'));
        const messages = path.join(dir, 'messages.jsonl');
        if (!meta?.id || !existsSync(messages)) {
          skip(context.stats, 'no conversation');
          continue;
        }
        if (context.known('kiro', meta.id)) {
          continue;
        }
        const started = Date.parse(meta.createdAt ?? '');
        const ended = Date.parse(meta.lastModifiedAt ?? meta.createdAt ?? '');
        if (Number.isNaN(started)) {
          skip(context.stats, 'no start time');
          continue;
        }
        if (context.now - ended < ACTIVE_MS) {
          skip(context.stats, 'still running');
          continue;
        }
        if (context.since !== undefined && ended < context.since) {
          skip(context.stats, 'before --since');
          continue;
        }
        const folders = [...(meta.workspacePaths ?? []), ...(meta.rootPaths ?? [])];
        if (onlyTemporary(context, folders)) {
          skip(context.stats, 'temporary folder');
          continue;
        }
        const steps = stepsFromKiroIde(readFileSync(messages, 'utf8').split('\n'));
        if (!steps.some((step) => step.kind === 'prompt')) {
          skip(context.stats, 'no prompt');
          continue;
        }
        fillTimes(steps, started, ended);
        yield {
          source: 'kiro-ide',
          target: 'kiro',
          surface: 'ide',
          nativeId: meta.id,
          title: meta.title,
          paths: [...new Set(folders)],
          model: meta.modelId,
          mode: meta.agentMode,
          startedMs: started,
          endedMs: Math.max(ended, lastTs(steps, started)),
          steps,
        };
      } catch (error) {
        context.stats.errors.push(`${hash}/${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
