import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import {
  ACTIVE_MS,
  asText,
  fillTimes,
  isRecord,
  onlyTemporary,
  lastTs,
  parseJson,
  skip,
  type ImportedSession,
  type ReaderContext,
  type Step,
} from './common.js';

/*
 * Cursor CLI (`cursor-agent`) keeps a conversation as `~/.cursor/chats/<project hash>/<uuid>/store.db` (+ `meta.json`
 * { createdAtMs, updatedAtMs, cwd, hasConversation } on newer versions):
 *   meta(key, value)      one row, value = hex of JSON { agentId, latestRootBlobId, name, mode, createdAt (ms) }
 *   blobs(id, data)       content-addressed. A message is a blob holding JSON { role, content } ({role: system|user|assistant|tool});
 *                         every other blob is protobuf that points at its children by their 32-byte id (field with length 0x20).
 * The order of the messages is the order a depth-first walk from `latestRootBlobId` reaches them. Assistant content parts
 * are `reasoning` (dropped), `text`, `tool-call` { toolCallId, toolName, args }; a `tool` message holds `tool-result`
 * { toolCallId, result }. The first user message is the environment block (`<user_info>`), the question is inside
 * `<user_query>` next to a `<timestamp>` tag, which is the only per-message time in the file.
 */

interface BlobRow {
  id: string;
  data: Buffer;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** `Friday, Nov 27, 2026, 2:28 PM (UTC+7)` to epoch ms. */
export function parseCursorTimestamp(text: string): number | null {
  const match = /([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}) ?(AM|PM)(?: \(UTC([+-]\d{1,2})(?::?(\d{2}))?\))?/i.exec(text);
  if (!match) return null;
  const month = MONTHS[match[1]!.toLowerCase()];
  if (month === undefined) return null;
  let hour = Number(match[4]) % 12;
  if (match[6]!.toUpperCase() === 'PM') hour += 12;
  const hours = match[7] ? Number(match[7]) : 0;
  const offset = hours + (Math.sign(hours || 1) * Number(match[8] ?? 0)) / 60;
  return Date.UTC(Number(match[3]), month, Number(match[2]), hour, Number(match[5])) - offset * 3_600_000;
}

function userQuery(text: string): { text: string; ts: number | null } | null {
  if (text.trimStart().startsWith('<user_info>')) return null;
  const queryStart = text.indexOf('<user_query>');
  const queryEnd = queryStart < 0 ? -1 : text.indexOf('</user_query>', queryStart + 12);
  const query = queryEnd < 0 ? null : text.slice(queryStart + 12, queryEnd).trim();
  const stamp = /<timestamp>([^<]*)<\/timestamp>/.exec(text);
  const body = query !== null ? query : text.replace(/<timestamp>[^<]*<\/timestamp>/g, '').trim();
  return body.trim() ? { text: body, ts: stamp ? parseCursorTimestamp(stamp[1]!) : null } : null;
}

/** Message blobs in conversation order. Falls back to row order when the walk finds nothing. */
export function orderedMessages(blobs: BlobRow[], rootId: string | undefined): Record<string, unknown>[] {
  const byId = new Map(blobs.map((blob) => [blob.id, blob]));
  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const blob = byId.get(id);
    if (!blob) return;
    if (blob.data[0] === 0x7b) {
      const parsed = parseJson<Record<string, unknown>>(blob.data.toString('utf8'));
      if (parsed && typeof parsed.role === 'string') out.push(parsed);
      return;
    }
    for (let i = 0; i + 33 <= blob.data.length; i += 1) {
      if (blob.data[i] !== 0x20) continue;
      const child = blob.data.toString('hex', i + 1, i + 33);
      if (byId.has(child) && !seen.has(child)) {
        visit(child);
        i += 32;
      }
    }
  };
  if (rootId) visit(rootId);
  if (out.length > 0) return out;
  for (const blob of blobs) {
    if (blob.data[0] !== 0x7b) continue;
    const parsed = parseJson<Record<string, unknown>>(blob.data.toString('utf8'));
    if (parsed && typeof parsed.role === 'string') out.push(parsed);
  }
  return out;
}

/** Turn ordered message blobs into steps. Exported for tests. */
export function stepsFromCursorMessages(messages: Record<string, unknown>[]): { steps: Step[]; workspace?: string } {
  const steps: Step[] = [];
  const tools = new Map<string, Extract<Step, { kind: 'tool' }>>();
  let workspace: string | undefined;
  for (const message of messages) {
    const parts = Array.isArray(message.content) ? message.content : typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : [];
    if (message.role === 'user') {
      for (const part of parts) {
        if (!isRecord(part) || typeof part.text !== 'string') continue;
        const info = /Workspace Path:\s*(\S[^\n]*)/.exec(part.text);
        if (info && !workspace) workspace = info[1]!.trim();
        const query = userQuery(part.text);
        if (query) steps.push({ kind: 'prompt', ts: query.ts, text: query.text });
      }
    } else if (message.role === 'assistant') {
      for (const part of parts) {
        if (!isRecord(part)) continue;
        if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) steps.push({ kind: 'reply', ts: null, text: part.text });
        else if (part.type === 'tool-call' && typeof part.toolName === 'string') {
          const tool: Extract<Step, { kind: 'tool' }> = {
            kind: 'tool',
            ts: null,
            id: String(part.toolCallId ?? `tool-${steps.length}`),
            name: part.toolName,
            input: part.args,
          };
          tools.set(tool.id, tool);
          steps.push(tool);
        }
      }
    } else if (message.role === 'tool') {
      for (const part of parts) {
        if (!isRecord(part) || part.type !== 'tool-result') continue;
        const tool = tools.get(String(part.toolCallId));
        if (!tool) continue;
        tool.output = asText(part.result);
        tool.ok = part.isError === true ? false : true;
      }
    }
  }
  return { steps, workspace };
}

export function* readCursorCli(context: ReaderContext): Generator<ImportedSession> {
  const root = context.paths.cursorChats;
  if (!existsSync(root)) return;
  for (const hash of readdirSync(root).sort()) {
    const hashDir = path.join(root, hash);
    let entries: string[];
    try {
      entries = readdirSync(hashDir).sort();
    } catch {
      continue;
    }
    for (const name of entries) {
      const dir = path.join(hashDir, name);
      const store = path.join(dir, 'store.db');
      if (!existsSync(store)) continue;
      context.stats.found += 1;
      let copy: string | null = null;
      try {
        if (context.known('cursor', name)) {
          continue;
        }
        const info = existsSync(path.join(dir, 'meta.json'))
          ? parseJson<{ createdAtMs?: number; updatedAtMs?: number; cwd?: string; hasConversation?: boolean }>(
              readFileSync(path.join(dir, 'meta.json'), 'utf8')
            )
          : undefined;
        if (info?.hasConversation === false) {
          skip(context.stats, 'no conversation');
          continue;
        }
        copy = context.temp.copyDb(store, `cursor-cli-${name}`);
        const db = new DatabaseSync(copy, { readOnly: true });
        let rows: BlobRow[];
        let head: { createdAt?: number; latestRootBlobId?: string } = {};
        try {
          const meta = db.prepare('SELECT value FROM meta LIMIT 1').get() as { value?: string } | undefined;
          head = (meta?.value && parseJson(Buffer.from(String(meta.value), 'hex').toString('utf8'))) || {};
          rows = (db.prepare('SELECT id, data FROM blobs').all() as { id: string; data: Uint8Array }[]).map((row) => ({
            id: row.id,
            data: Buffer.from(row.data),
          }));
        } finally {
          db.close();
        }
        const { steps, workspace } = stepsFromCursorMessages(orderedMessages(rows, head.latestRootBlobId));
        const cwd = info?.cwd ?? workspace;
        const started = info?.createdAtMs ?? head.createdAt ?? statSync(store).birthtimeMs;
        const ended = info?.updatedAtMs ?? statSync(store).mtimeMs;
        if (context.now - ended < ACTIVE_MS) {
          skip(context.stats, 'still running');
          continue;
        }
        if (context.since !== undefined && ended < context.since) {
          skip(context.stats, 'before --since');
          continue;
        }
        if (onlyTemporary(context, [cwd])) {
          skip(context.stats, 'temporary folder');
          continue;
        }
        if (!steps.some((step) => step.kind === 'prompt')) {
          skip(context.stats, 'no prompt');
          continue;
        }
        fillTimes(steps, started, ended);
        yield {
          source: 'cursor-cli',
          target: 'cursor',
          surface: 'cli',
          nativeId: name,
          paths: cwd ? [cwd] : [],
          startedMs: started,
          endedMs: Math.max(ended, lastTs(steps, started)),
          steps,
        };
      } catch (error) {
        context.stats.errors.push(`${hash}/${name}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        if (copy) context.temp.discard(copy);
      }
    }
  }
}
