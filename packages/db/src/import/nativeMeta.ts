import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { AccDatabase } from '../client.js';
import { defaultSourcePaths, isRecord, parseJson, type SourcePaths } from './common.js';

/*
 * Title and model of a hook-captured Kiro session, read from the files Kiro keeps for itself (read-only):
 *   IDE  `~/.kiro/sessions/<workspace hash>/<sess_id>/session.json`  { title, modelId, ... }
 *   CLI  `~/.kiro/sessions/cli/<uuid>.json`                          { title, session_state.conversation_metadata.user_turn_metadatas[].model }
 * Hooks never carry a chat title, so a long-running chat would show up untitled. Cursor keeps its chat names in a SQLite
 * store that is only read by `acc sessions import`, so it is not covered here.
 */

export interface NativeMeta {
  title?: string;
  model?: string;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;
const TITLE_MAX = 300;

function clean(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : undefined;
}

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const data = parseJson<unknown>(readFileSync(file, 'utf8'));
    return isRecord(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

function cliModel(data: Record<string, unknown>): string | undefined {
  const state = data.session_state;
  if (!isRecord(state) || !isRecord(state.conversation_metadata)) return undefined;
  const turns = state.conversation_metadata.user_turn_metadatas;
  if (!Array.isArray(turns)) return undefined;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    const model = isRecord(turn) ? clean(turn.model, 100) : undefined;
    if (model) return model;
  }
  return undefined;
}

/** Title and model of one Kiro session from its own files, or null when there is no file for that id. */
export function readKiroNativeMeta(nativeId: string, paths: SourcePaths = defaultSourcePaths()): NativeMeta | null {
  if (!SAFE_ID.test(nativeId)) return null;
  const root = paths.kiroSessions;
  if (!existsSync(root)) return null;
  if (nativeId.startsWith('sess_')) {
    let hashes: string[];
    try {
      hashes = readdirSync(root).filter((name) => name !== 'cli');
    } catch {
      return null;
    }
    for (const hash of hashes) {
      const file = path.join(root, hash, nativeId, 'session.json');
      if (!existsSync(file)) continue;
      const data = readJson(file);
      if (!data) return null;
      return { title: clean(data.title, TITLE_MAX), model: clean(data.modelId, 100) };
    }
    return null;
  }
  const file = path.join(root, 'cli', `${nativeId}.json`);
  if (!existsSync(file)) return null;
  const data = readJson(file);
  if (!data) return null;
  return { title: clean(data.title, TITLE_MAX), model: cliModel(data) };
}

export interface FillNativeMetaOptions {
  paths?: SourcePaths;
  /** Epoch ms used as "now". */
  now?: number;
  /** Besides running and idle sessions, sessions with activity in this window are checked. Default one day. */
  recentMs?: number;
}

export interface FillNativeMetaResult {
  checked: number;
  titles: number;
  models: number;
}

/**
 * Copy title and model from Kiro's own session files into hook-captured Kiro sessions that have none yet. A value that
 * is already set (a title the user typed in ACC, a model a hook reported) is never replaced. Only running and idle
 * sessions, and those with activity in the last day, are looked at, so old sessions cost nothing.
 */
export function fillNativeSessionMeta(db: AccDatabase, options: FillNativeMetaOptions = {}): FillNativeMetaResult {
  const paths = options.paths ?? defaultSourcePaths();
  const now = options.now ?? Date.now();
  const since = new Date(now - (options.recentMs ?? 86_400_000)).toISOString();
  const result: FillNativeMetaResult = { checked: 0, titles: 0, models: 0 };
  const candidates = db.$sqlite
    .prepare(
      `SELECT id, native_id AS nativeId, title, model FROM agent_sessions
       WHERE target_id = 'kiro' AND native_id IS NOT NULL AND source IS NULL AND (title IS NULL OR model IS NULL)
         AND (status IN ('running', 'idle') OR last_event_at >= ?)`
    )
    .all(since) as { id: string; nativeId: string; title: string | null; model: string | null }[];
  const setTitle = db.$sqlite.prepare('UPDATE agent_sessions SET title = ? WHERE id = ? AND title IS NULL');
  const setModel = db.$sqlite.prepare('UPDATE agent_sessions SET model = ? WHERE id = ? AND model IS NULL');
  for (const row of candidates) {
    result.checked += 1;
    const meta = readKiroNativeMeta(row.nativeId, paths);
    if (!meta) continue;
    if (row.title === null && meta.title) result.titles += Number(setTitle.run(meta.title, row.id).changes);
    if (row.model === null && meta.model) result.models += Number(setModel.run(meta.model, row.id).changes);
  }
  return result;
}
