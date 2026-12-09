import type { AccDatabase } from '../client.js';
import { purgeContent, readSessionContent } from './content.js';

/*
 * Side chats: short helper conversations next to a running ACP session. A side chat is a row of agent_sessions with
 * `kind = 'side'` and `parent_session_id` set to the main session. The rows are written by AcpRecorder like any ACP session;
 * this file reads and deletes them.
 */

export interface SideSessionItem {
  id: string;
  agent: string;
  title: string | null;
  status: string;
  startedAt: string;
  lastEventAt: string;
}

/** The side chats of one session, newest activity first. */
export function listSideSessions(db: AccDatabase, parentId: string): SideSessionItem[] {
  return db.$sqlite
    .prepare(
      `SELECT id, target_id AS agent, title, status, started_at AS startedAt, last_event_at AS lastEventAt FROM agent_sessions
       WHERE source = 'acp' AND kind = 'side' AND parent_session_id = ? ORDER BY last_event_at DESC, id DESC`
    )
    .all(parentId) as unknown as SideSessionItem[];
}

export interface SideSession {
  id: string;
  parentId: string;
  agent: string;
  workspaceId: string;
  cwd: string | null;
  status: string;
}

/** One side chat, or null when the id is not a side chat. */
export function getSideSession(db: AccDatabase, id: string): SideSession | null {
  const row = db.$sqlite
    .prepare(
      `SELECT id, parent_session_id AS parentId, target_id AS agent, workspace_id AS workspaceId, origin_path AS cwd, status
       FROM agent_sessions WHERE id = ? AND source = 'acp' AND kind = 'side' AND parent_session_id IS NOT NULL`
    )
    .get(id) as SideSession | undefined;
  return row ?? null;
}

export interface SideMessage {
  role: 'user' | 'agent';
  text: string;
  ts: number;
}

/** The text of a side chat: what the person typed and what the agent said, the replies of one turn joined. Tool steps are left out. */
export function readSideThread(db: AccDatabase, accHome: string, id: string): SideMessage[] {
  const out: SideMessage[] = [];
  let lastWasReply = false;
  for (const record of readSessionContent(db, accHome, id)) {
    if (record.kind === 'prompt' && record.text) {
      out.push({ role: 'user', text: record.text, ts: record.ts });
      lastWasReply = false;
    } else if (record.kind === 'reply' && record.text) {
      const last = out[out.length - 1];
      if (lastWasReply && last) last.text = `${last.text}\n\n${record.text}`;
      else out.push({ role: 'agent', text: record.text, ts: record.ts });
      lastWasReply = true;
    }
  }
  return out;
}

export interface TurnSummary {
  /** 1-based number of the turn in the session. */
  turn: number;
  prompt: string;
  /** Empty while the agent has not answered yet. */
  reply: string;
}

/** The last `count` turns of a session with the prompt and the reply text. The caller shortens them. */
export function lastTurnSummaries(db: AccDatabase, accHome: string, sessionId: string, count = 3): TurnSummary[] {
  const turns: TurnSummary[] = [];
  for (const record of readSessionContent(db, accHome, sessionId)) {
    if (record.kind === 'prompt') turns.push({ turn: turns.length + 1, prompt: record.text ?? '', reply: '' });
    else if (record.kind === 'reply' && record.text) {
      const last = turns[turns.length - 1];
      if (last) last.reply = last.reply ? `${last.reply}\n\n${record.text}` : record.text;
    }
  }
  return turns.slice(-Math.max(0, count));
}

/**
 * Remove a side chat: its row, events, edited-file rows, approval records and stored content. Refuses (false) anything that is
 * not a side chat, so a main session cannot be deleted through this. The caller stops the host first.
 */
export function deleteSideSession(db: AccDatabase, accHome: string, id: string): boolean {
  if (!getSideSession(db, id)) return false;
  purgeContent(db, accHome, { sessionIds: [id] });
  const sqlite = db.$sqlite;
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    for (const table of ['agent_events', 'agent_session_files', 'acp_permissions', 'agent_content']) {
      sqlite.prepare(`DELETE FROM ${table} WHERE session_id = ?`).run(id);
    }
    sqlite.prepare("DELETE FROM agent_sessions WHERE id = ? AND kind = 'side'").run(id);
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
  return true;
}
