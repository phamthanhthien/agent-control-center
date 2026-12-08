import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { buildReplay, buildSideSeed, sharedAcpManager, type HostState } from '@acc/acp';
import {
  closeDatabase,
  getSessionChangeContext,
  getSideSession,
  lastTurnSummaries,
  listSideSessions,
  openDatabase,
  readSideThread,
  type AccDatabase,
  type SideMessage,
  type SideSessionItem,
} from '@acc/db';
import { readChanges } from './changes';

/* Reads for side chats and the context block a new side host starts with. Nothing here writes; the actions are in side-actions.ts. */

/** A side host stops after this long with nothing to do. Opening the chat again starts a fresh one. */
export const SIDE_IDLE_MS = 10 * 60 * 1000;

const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');
export const accHomeDir = home;

export function withSideDb<T>(fn: (db: AccDatabase) => T, fallback: T): T {
  const file = path.join(home(), 'acc.db');
  if (!existsSync(file)) return fallback;
  const db = openDatabase(file);
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

export interface SideChatItem extends SideSessionItem {
  /** This server runs the host of the chat right now. */
  open: boolean;
}

export interface SideChatList {
  chats: SideChatItem[];
}

/** The side chats of one session, newest first. */
export function readSideChats(parentId: string): SideChatList {
  const manager = sharedAcpManager();
  return { chats: withSideDb((db) => listSideSessions(db, parentId), []).map((chat) => ({ ...chat, open: Boolean(manager.get(chat.id)) })) };
}

export interface SideThread {
  id: string;
  parentId: string;
  agent: string;
  messages: SideMessage[];
  /** What the host is doing; null when the chat has no running host (it starts again with the next question). */
  hostState: HostState | null;
  /** The agent is answering now. */
  working: boolean;
  /** The last turn failed. */
  failed: boolean;
}

export function readSideChat(id: string): SideThread | null {
  const host = sharedAcpManager().get(id);
  return withSideDb((db) => {
    const side = getSideSession(db, id);
    if (!side) return null;
    const open = db.$sqlite
      .prepare(
        "SELECT type FROM agent_events WHERE session_id = ? AND type IN ('turn.start', 'turn.stop', 'turn.error', 'session.end') ORDER BY seq DESC LIMIT 1"
      )
      .get(id) as { type: string } | undefined;
    return {
      id,
      parentId: side.parentId,
      agent: side.agent,
      messages: readSideThread(db, home(), id),
      hostState: host?.status ?? null,
      working: host ? host.status === 'running' || host.status === 'waiting_permission' : open?.type === 'turn.start',
      failed: open?.type === 'turn.error' || side.status === 'error',
    } satisfies SideThread;
  }, null);
}

/** The ACP session a side chat can be opened next to: its folder and what the seed is built from. Null for any other id. */
export function readSideParent(parentId: string): { id: string; agent: string; workspaceId: string; cwd: string; title: string | null } | null {
  return withSideDb((db) => {
    const ctx = getSessionChangeContext(db, parentId);
    if (!ctx) return null;
    const row = db.$sqlite.prepare("SELECT target_id AS agent, title FROM agent_sessions WHERE id = ? AND source = 'acp' AND kind = 'main'").get(parentId) as
      { agent: string; title: string | null } | undefined;
    return row ? { id: parentId, agent: row.agent, workspaceId: ctx.workspaceId, cwd: ctx.cwd, title: row.title } : null;
  }, null);
}

/**
 * The context block for a side host: built by ACC from the main session's title, its last 3 turns and its changed files, and
 * the earlier text of the side thread when the chat is reopened. Cut to 3 KB (the replay adds its own 2 KB).
 */
export async function buildContextFor(parentId: string, sideId: string | null): Promise<string> {
  const parent = readSideParent(parentId);
  if (!parent) return '';
  const turns = withSideDb((db) => lastTurnSummaries(db, home(), parentId, 3), []);
  const changes = await readChanges(parentId);
  const files = changes.ok ? changes.data.files.map((file) => ({ path: file.path, status: file.status })) : [];
  const seed = buildSideSeed({ title: parent.title, turns, files });
  const replay = sideId ? buildReplay(withSideDb((db) => readSideThread(db, home(), sideId), [])) : '';
  return replay ? `${seed}\n\n${replay}` : seed;
}
