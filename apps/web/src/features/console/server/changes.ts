import 'server-only';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { AGENTS, commitsSince, fileDiff, listChanges, sharedAcpManager, type ChangedFile, type FileDiff, type HistoryCommit } from '@acc/acp';
import { readEnabledAgents } from '@/lib/server/enabled-agents';
import {
  closeDatabase,
  countSessionTurns,
  getSessionChangeContext,
  listSessionFileEdits,
  openDatabase,
  type SessionChangeContext,
  type SessionFileEdit,
} from '@acc/db';

/* What the Changes panel shows: the files a session changed in its folder, read from git and joined with the edit events the
 * session recorded. Nothing here writes; the revert and commit actions live in changes-actions.ts. */

/** Which commit the diff is taken against, and why: it decides the notice the panel shows. */
export type BaseKind = 'worktree' | 'session-start' | 'head';

export interface ChangeFile extends ChangedFile {
  /** Turns (1-based) in which the agent edited this file, from the recorded edit events. Empty when no edit event names it. */
  turns: number[];
  /** True when git sees the change but no recorded edit does: a shell command, another program, or the person. */
  unknownTurn: boolean;
  /** The file already had uncommitted changes when the session started, so the diff holds the person's changes too. */
  wasDirty: boolean;
}

export interface ChangesData {
  sessionId: string;
  baseKind: BaseKind;
  /** Short form of the commit the diff is against. */
  base: string;
  /** Number of turns of the session, and the number of the last one. */
  turns: number;
  files: ChangeFile[];
  /** The agent is mid-turn, so reverting and committing are held back. */
  busy: boolean;
  /** Absolute path of the repository root, for "Open in editor" links. */
  root: string;
  /** Editor URL scheme of the session's agent (or of another enabled agent); null when none is known. */
  editor: string | null;
}

export type ChangesResult = { ok: true; data: ChangesData } | { ok: false; message: string };

const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');

function withDb<T>(fn: (db: ReturnType<typeof openDatabase>) => T): T | null {
  const file = path.join(home(), 'acc.db');
  if (!existsSync(file)) return null;
  const db = openDatabase(file);
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

const slash = (value: string): string => value.replace(/\\/g, '/');

export interface ChangeTarget {
  ctx: SessionChangeContext;
  base: string;
  baseKind: BaseKind;
}

/** The folder and the base commit of a session, or null when there is no such ACP session. */
export function resolveTarget(sessionId: string): { target: ChangeTarget; edits: SessionFileEdit[]; turns: number; agent: string } | null {
  return withDb((db) => {
    const ctx = getSessionChangeContext(db, sessionId);
    if (!ctx) return null;
    const row = db.$sqlite.prepare('SELECT target_id AS agent FROM agent_sessions WHERE id = ?').get(sessionId) as { agent: string };
    const base = ctx.baseSha ?? ctx.startSha ?? 'HEAD';
    const baseKind: BaseKind = ctx.baseSha ? 'worktree' : ctx.startSha ? 'session-start' : 'head';
    return { target: { ctx, base, baseKind }, edits: listSessionFileEdits(db, sessionId), turns: countSessionTurns(db, sessionId), agent: row.agent };
  });
}

/** Edit events carry paths from the session folder; git paths start at the repository root. */
function turnsByPath(edits: SessionFileEdit[], cwd: string, root: string): Map<string, Set<number>> {
  // git reports the real path of the root, so a session folder reached through a symlink (/tmp on macOS) is resolved too.
  let real = cwd;
  try {
    real = realpathSync(cwd);
  } catch {
    // keep the recorded path
  }
  const prefix = slash(path.relative(root, real));
  const map = new Map<string, Set<number>>();
  for (const edit of edits) {
    if (edit.turn === null) continue;
    const key = slash(path.posix.normalize(prefix && prefix !== '.' ? `${prefix}/${edit.path}` : edit.path));
    (map.get(key) ?? map.set(key, new Set()).get(key)!).add(edit.turn);
  }
  return map;
}

/**
 * URL scheme to open files in an editor: the one of the session's own agent when that adapter is switched on, otherwise the
 * first switched-on adapter that has one. Null when none does, and the panel then hides "Open in editor".
 */
export function editorSchemeFor(agentTarget: string, enabled: readonly string[] = readEnabledAgents()): string | null {
  const schemeOf = (target: string) => Object.values(AGENTS).find((spec) => spec.target === target)?.editorScheme ?? null;
  const on = new Set(enabled);
  return (
    [agentTarget, ...enabled]
      .filter((target) => on.has(target))
      .map(schemeOf)
      .find(Boolean) ?? null
  );
}

/** The changed files of a session with their turns. The reason is plain text when git cannot be read. */
export async function readChanges(sessionId: string): Promise<ChangesResult> {
  const found = resolveTarget(sessionId);
  if (!found) return { ok: false, message: 'This session has no recorded folder' };
  const { target, edits, turns, agent } = found;
  if (!existsSync(target.ctx.cwd)) return { ok: false, message: 'The session folder no longer exists' };
  try {
    const list = await listChanges({ cwd: target.ctx.cwd, base: target.base });
    const edited = turnsByPath(edits, target.ctx.cwd, list.root);
    const dirty = new Set((target.ctx.startDirty ?? []).map(slash));
    const files: ChangeFile[] = list.files.map((file) => {
      const seen = [...(edited.get(file.path) ?? [])].sort((a, b) => a - b);
      return {
        ...file,
        turns: seen,
        unknownTurn: seen.length === 0,
        wasDirty: dirty.has(file.path) || (file.oldPath ? dirty.has(file.oldPath) : false),
      };
    });
    const host = sharedAcpManager().get(sessionId);
    return {
      ok: true,
      data: {
        sessionId,
        baseKind: target.baseKind,
        base: target.base === 'HEAD' ? 'HEAD' : target.base.slice(0, 8),
        turns,
        files,
        busy: host?.status === 'running' || host?.status === 'waiting_permission',
        root: list.root,
        editor: editorSchemeFor(agent),
      },
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not read the changes' };
  }
}

export type DiffResult = { ok: true; diff: FileDiff } | { ok: false; message: string };

/** The diff of one changed file of a session. `force` returns the text of a binary-or-huge summary case where it can. */
export async function readFileDiffOf(sessionId: string, file: string, force: boolean): Promise<DiffResult> {
  const found = resolveTarget(sessionId);
  if (!found) return { ok: false, message: 'This session has no recorded folder' };
  try {
    return { ok: true, diff: await fileDiff({ cwd: found.target.ctx.cwd, base: found.target.base, path: file, force }) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not read the diff' };
  }
}

export type HistoryResult = { ok: true; commits: HistoryCommit[] } | { ok: false; message: string };

/** Commits on the session folder's branch since the base. */
export async function readHistory(sessionId: string): Promise<HistoryResult> {
  const found = resolveTarget(sessionId);
  if (!found) return { ok: false, message: 'This session has no recorded folder' };
  try {
    return { ok: true, commits: await commitsSince({ cwd: found.target.ctx.cwd, base: found.target.base }) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not read the history' };
  }
}
