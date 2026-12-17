import { configInjectDefault } from '@acc/core';
import type { AccDatabase } from '../client.js';
import { handoffOfSession, handoffSettings, listHandoffSettings, listHandoffs, renderResumePrompt, type HandoffRow, type HandoffStatus } from './handoff.js';

/*
 * Read shaping for the Handoff card, the Threads page and the Privacy switches. The dashboard process and the
 * local server both call these, so both produce the same payload. PRIVACY: nothing here leaves the machine.
 */

export interface HandoffCardData {
  workspace: string;
  branch: string;
  spec: string;
  status: HandoffStatus;
  updatedAt: string;
  /** Tool that wrote it last (`kiro`, `cursor`) and its surface. */
  tool: string | null;
  surface: string | null;
  /** Every tool and surface of the thread, most recent first. More than one means the thread mixed tools. */
  tools: string[];
  goal: string | null;
  next: string | null;
  /** When the turn that was cut off started, while it has not been followed by a finished turn. */
  interruptedAt: string | null;
  files: string[];
  /** Subject of the last commit, shown when no change is pending. Null when git is unknown. */
  cleanSince: string | null;
  failed: string[];
  sessions: number;
  turns: number;
  /** The agent wrote its part before the latest events. */
  stale: boolean;
  /** The text the Copy button puts on the clipboard. */
  resumePrompt: string;
  lastSessionId: string | null;
}

export type HandoffCard = { state: 'ok'; data: HandoffCardData; nowMs: number } | { state: 'off'; workspace: string } | { state: 'none'; workspace: string };

export interface ThreadsData {
  nowMs: number;
  threads: HandoffCardData[];
}

export interface HandoffSwitches {
  /** Global switches. `inject` follows the global row, then `defaults.inject` (off). */
  enabled: boolean;
  inject: boolean;
  /** Tool that writes the narrative for `acc handoff write --summarize`. */
  summarizeTool: 'kiro' | 'cursor' | 'off';
  repos: { workspace: string; enabled: boolean; inject: boolean }[];
}

export function toCard(row: HandoffRow): HandoffCardData {
  const { auto, narrative } = row;
  return {
    workspace: row.workspaceId,
    branch: row.branch,
    spec: row.spec,
    status: row.status,
    updatedAt: row.updatedAt,
    tool: row.lastTool,
    surface: row.lastSurface,
    tools: auto.tools ?? [],
    goal: narrative?.goal ?? auto.firstPrompt ?? null,
    next: narrative?.next ?? (auto.interrupted?.prompt ? auto.interrupted.prompt : null),
    interruptedAt: auto.interrupted?.at ?? null,
    files: auto.files.slice(0, 8).map((file) => file.path),
    cleanSince: auto.git && auto.files.length === 0 ? (auto.git.lastCommit ?? '') : null,
    failed: auto.failedCommands.slice(0, 4).map((item) => item.command),
    sessions: auto.sessions,
    turns: auto.turns,
    stale: Boolean(row.narrativeAt && auto.lastEventAt > row.narrativeAt),
    resumePrompt: renderResumePrompt(row),
    lastSessionId: row.lastSessionId,
  };
}

/** The handoff the session belongs to, for the session page. */
export function readSessionHandoffCore(db: AccDatabase, sessionId: string, workspaceId: string, nowMs = Date.now()): HandoffCard {
  if (!handoffSettings(db, workspaceId).enabled) return { state: 'off', workspace: workspaceId };
  const row = handoffOfSession(db, sessionId);
  return row ? { state: 'ok', data: toCard(row), nowMs } : { state: 'none', workspace: workspaceId };
}

/** The newest thread of a repo, for the repo page. */
export function readRepoHandoffCore(db: AccDatabase, workspaceId: string, nowMs = Date.now()): HandoffCard {
  if (!handoffSettings(db, workspaceId).enabled) return { state: 'off', workspace: workspaceId };
  const row = listHandoffs(db, { workspaceId })[0];
  return row ? { state: 'ok', data: toCard(row), nowMs } : { state: 'none', workspace: workspaceId };
}

/** Every thread of a repo that has handoff on, newest first. */
export function readThreadsCore(db: AccDatabase, nowMs = Date.now()): ThreadsData {
  return {
    nowMs,
    threads: listHandoffs(db)
      .filter((row) => handoffSettings(db, row.workspaceId).enabled)
      .map(toCard),
  };
}

export function readHandoffSwitchesCore(db: AccDatabase): HandoffSwitches {
  const rows = listHandoffSettings(db);
  const global = rows[0]?.global;
  return {
    enabled: global?.enabled !== false,
    // No global row: show the real default (`defaults.inject`, off unless the owner turned it on).
    inject: global?.inject ?? configInjectDefault(),
    summarizeTool: global?.summarizeTool ?? 'kiro',
    repos: rows.map((row) => ({ workspace: row.workspaceId, enabled: row.enabled, inject: row.inject })),
  };
}
