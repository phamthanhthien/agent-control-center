import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { repoRootOf } from '../sessions/workspaceAuto.js';
import {
  ACTIVE_MS,
  asText,
  fileUriToPath,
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
 * Cursor IDE keeps every chat ("composer") in `globalStorage/state.vscdb`, table cursorDiskKV(key, value):
 *   composerData:<composerId>             JSON { composerId, name, createdAt, lastUpdatedAt (ms), unifiedMode, modelConfig.modelName,
 *                                         fullConversationHeadersOnly: [{ bubbleId, type }] in order, originalFileStates{file:// uri} }
 *   bubbleId:<composerId>:<bubbleId>      JSON bubble { type: 1 user | 2 assistant, text, createdAt (ISO), thinking?,
 *                                         toolFormerData?: { toolCallId, name, rawArgs | params, result, status } }
 * The folder a chat belongs to is not in the global file. The per-workspace `workspaceStorage/<id>/state.vscdb` lists its
 * composers in ItemTable `composer.composerData` (allComposers[].composerId) and `workspace.json` names the folder.
 * Chats no workspace claims are placed by the files their tool calls touched (the git root they share).
 * About half of the composers are empty drafts (no bubbles): skipped.
 */

interface ComposerData {
  composerId?: string;
  name?: string;
  createdAt?: number;
  lastUpdatedAt?: number;
  unifiedMode?: string;
  isDraft?: boolean;
  modelConfig?: { modelName?: string };
  fullConversationHeadersOnly?: { bubbleId: string; type?: number }[];
  originalFileStates?: Record<string, unknown>;
}

interface Bubble {
  type?: number;
  text?: string;
  createdAt?: string;
  toolFormerData?: { toolCallId?: string; name?: string; rawArgs?: string; params?: string; result?: unknown; status?: string };
}

const PATH_IN_TEXT = /(?:\/Users|\/home)\/[^\s"'\\,)<>]+/g;

function jsonOf(value: unknown): unknown {
  if (value instanceof Uint8Array) return parseJson(Buffer.from(value).toString('utf8'));
  return typeof value === 'string' ? parseJson(value) : undefined;
}

/** composerId to folder, from every workspace's own state file. */
export function composerFolders(context: ReaderContext): Map<string, string> {
  const map = new Map<string, string>();
  const root = context.paths.cursorWorkspaceStorage;
  if (!existsSync(root)) return map;
  for (const id of readdirSync(root).sort()) {
    const describe = path.join(root, id, 'workspace.json');
    const state = path.join(root, id, 'state.vscdb');
    if (!existsSync(describe) || !existsSync(state)) continue;
    const info = parseJson<{ folder?: string; workspace?: string }>(readFileSync(describe, 'utf8'));
    const folder = info?.folder ? fileUriToPath(info.folder) : undefined;
    if (!folder) continue;
    let copy: string | null = null;
    try {
      copy = context.temp.copyDb(state, `cursor-ws-${id}`);
      const db = new DatabaseSync(copy, { readOnly: true });
      try {
        const row = db.prepare("SELECT value FROM ItemTable WHERE key = 'composer.composerData'").get() as { value?: unknown } | undefined;
        const data = jsonOf(row?.value);
        const all = isRecord(data) && Array.isArray(data.allComposers) ? data.allComposers : [];
        for (const item of all) if (isRecord(item) && typeof item.composerId === 'string' && !map.has(item.composerId)) map.set(item.composerId, folder);
      } finally {
        db.close();
      }
    } catch {
      // A workspace file that cannot be read only means its chats are placed by their files.
    } finally {
      if (copy) context.temp.discard(copy);
    }
  }
  return map;
}

/** Git roots of the files a chat touched, most used first. */
export function foldersFromFiles(texts: string[], uris: string[]): string[] {
  const counts = new Map<string, number>();
  const note = (file: string): void => {
    const root = repoRootOf(file);
    if (root) counts.set(root, (counts.get(root) ?? 0) + 1);
  };
  for (const uri of uris) note(fileUriToPath(uri));
  for (const text of texts) for (const match of text.match(PATH_IN_TEXT) ?? []) note(match.replace(/[.:;]+$/, ''));
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([folder]) => folder);
}

/** Turn bubbles into steps. Exported for tests. */
export function stepsFromBubbles(bubbles: Bubble[]): { steps: Step[]; argTexts: string[] } {
  const steps: Step[] = [];
  const argTexts: string[] = [];
  for (const bubble of bubbles) {
    const at = bubble.createdAt ? Date.parse(bubble.createdAt) : Number.NaN;
    const ts = Number.isNaN(at) ? null : at;
    const tool = bubble.toolFormerData;
    if (bubble.type === 1) {
      if (bubble.text?.trim()) steps.push({ kind: 'prompt', ts, text: bubble.text });
    } else if (bubble.type === 2 && tool?.name) {
      const raw = tool.rawArgs || tool.params || '';
      if (raw) argTexts.push(raw);
      steps.push({
        kind: 'tool',
        ts,
        id: tool.toolCallId ?? `tool-${steps.length}`,
        name: tool.name,
        input: raw ? (parseJson(raw) ?? raw) : undefined,
        output: tool.result === undefined ? undefined : asText(tool.result),
        ok: tool.status ? tool.status === 'completed' : undefined,
      });
    } else if (bubble.type === 2 && bubble.text?.trim()) steps.push({ kind: 'reply', ts, text: bubble.text });
  }
  return { steps, argTexts };
}

export function* readCursorIde(context: ReaderContext): Generator<ImportedSession> {
  const source = context.paths.cursorGlobalDb;
  if (!existsSync(source)) return;
  const folders = composerFolders(context);
  const copy = context.temp.copyDb(source, 'cursor-global');
  const db = new DatabaseSync(copy, { readOnly: true });
  try {
    db.exec('PRAGMA temp_store = 2');
    const list = db.prepare("SELECT key FROM cursorDiskKV WHERE key >= 'composerData:' AND key < 'composerData;'").all() as { key: string }[];
    const one = db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?');
    for (const { key } of list) {
      const composerId = key.slice('composerData:'.length);
      context.stats.found += 1;
      try {
        if (context.known('cursor', composerId)) {
          continue;
        }
        const data = jsonOf((one.get(key) as { value?: unknown } | undefined)?.value) as ComposerData | undefined;
        const headers = data?.fullConversationHeadersOnly ?? [];
        if (!data || headers.length === 0) {
          skip(context.stats, 'no conversation');
          continue;
        }
        const ended = data.lastUpdatedAt ?? data.createdAt ?? 0;
        if (context.now - ended < ACTIVE_MS) {
          skip(context.stats, 'still running');
          continue;
        }
        if (context.since !== undefined && ended < context.since) {
          skip(context.stats, 'before --since');
          continue;
        }
        const bubbles: Bubble[] = [];
        for (const header of headers) {
          const bubble = jsonOf((one.get(`bubbleId:${composerId}:${header.bubbleId}`) as { value?: unknown } | undefined)?.value) as Bubble | undefined;
          if (bubble) bubbles.push(bubble);
        }
        const { steps, argTexts } = stepsFromBubbles(bubbles);
        if (!steps.some((step) => step.kind === 'prompt')) {
          skip(context.stats, 'no prompt');
          continue;
        }
        const claimed = folders.get(composerId);
        const placed = claimed ? [claimed] : foldersFromFiles(argTexts, Object.keys(data.originalFileStates ?? {}));
        if (onlyTemporary(context, placed)) {
          skip(context.stats, 'temporary folder');
          continue;
        }
        const started = data.createdAt ?? ended;
        fillTimes(steps, started, ended);
        yield {
          source: 'cursor',
          target: 'cursor',
          surface: 'ide',
          nativeId: composerId,
          title: data.name,
          paths: placed,
          model: data.modelConfig?.modelName,
          mode: data.unifiedMode,
          startedMs: started,
          endedMs: Math.max(ended, lastTs(steps, started)),
          steps,
        };
      } catch (error) {
        context.stats.errors.push(`${composerId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } finally {
    db.close();
    context.temp.discard(copy);
  }
}
