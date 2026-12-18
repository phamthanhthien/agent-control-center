import { existsSync } from 'node:fs';
import path from 'node:path';
import { AGENTS, sharedAcpManager } from '@acc/acp';
import { childFiles, closeDatabase, getChildSession, lastAssistantMessage, listChildSessions, openDatabase, type AccDatabase } from '@acc/db';
import type { ChildInfo, ParentInfo } from '@acc/server/console';
import { accHome } from '../commands/engine.js';

/* Console, Children panel (ported from apps/web). The reads the Agents page shows: the Children strip and the cards. The
 * broker that answers `start_session` requests is in dashboard-acp.ts. */

const home = accHome;

/** Runs `fn` on a read-only look at acc.db; the fallback when the file is missing or the read fails. */
export function withDb<T>(fn: (db: AccDatabase) => T, fallback: T): T {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return fallback;
  const db = openDatabase(file);
  try {
    return fn(db);
  } catch {
    return fallback;
  } finally {
    closeDatabase(db);
  }
}

const SUMMARY_CHARS = 700;
// The last message of a child is read from its stored content, which is slow: it is read again only when the child has changed.
const summaries = new Map<string, { at: string; text: string }>();

function summaryOf(db: AccDatabase, id: string, lastEventAt: string): string {
  const cached = summaries.get(id);
  if (cached && cached.at === lastEventAt) return cached.text;
  const text = lastAssistantMessage(db, home(), id).trim();
  const cut = text.length > SUMMARY_CHARS ? `${text.slice(0, SUMMARY_CHARS).trimEnd()}…` : text;
  summaries.set(id, { at: lastEventAt, text: cut });
  if (summaries.size > 500) summaries.delete(summaries.keys().next().value as string);
  return cut;
}

const labelOf = (agent: string): string => Object.values(AGENTS).find((spec) => spec.target === agent || spec.id === agent)?.label ?? agent;

/** The children of a session, oldest first, for the Children strip and the cards. */
export function readChildren(db: AccDatabase, parentId: string): ChildInfo[] {
  const manager = sharedAcpManager();
  return listChildSessions(db, parentId).map((child) => ({
    id: child.id,
    agent: child.agent,
    label: labelOf(child.agent),
    title: child.title,
    status: child.status,
    workspace: child.worktreePath ? 'worktree' : 'shared',
    readonly: child.readonly,
    depth: child.depth,
    branch: child.branch,
    worktreeState: child.worktreeState,
    live: child.live,
    hosted: Boolean(manager.get(child.id)),
    summary: child.status === 'working' || child.status === 'queued' ? '' : summaryOf(db, child.id, child.lastEventAt),
    files: childFiles(db, child.id).length,
    lastEventAt: child.lastEventAt,
  }));
}

/** The session a child belongs to, for the link back. Null for a main session. */
export function readParent(db: AccDatabase, id: string): ParentInfo | null {
  const child = getChildSession(db, id);
  if (!child) return null;
  const row = db.$sqlite.prepare("SELECT id, title, target_id AS agent FROM agent_sessions WHERE id = ? AND source = 'acp'").get(child.parentId) as
    { id: string; title: string | null; agent: string } | undefined;
  return row ? { id: row.id, title: row.title, agent: row.agent, label: labelOf(row.agent) } : null;
}
