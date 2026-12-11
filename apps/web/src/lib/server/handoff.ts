import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { ingestNow } from '@acc/cli';
import { configInjectDefault } from '@acc/core';
import {
  closeDatabase,
  handoffOfSession,
  handoffSettings,
  listHandoffSettings,
  listHandoffs,
  openDatabase,
  renderResumePrompt,
  type AccDatabase,
  type HandoffRow,
  type HandoffStatus,
} from '@acc/db';
import { measureHandoffIngest, type HandoffIngestMeasurement } from './handoff-ingest-measurement';
import { measureHandoffRead, type HandoffReadMeasurement } from './handoff-read-measurement';

/* Read helpers for the Handoff card, the Threads page and the Privacy switches. Server only. PRIVACY: nothing here leaves the machine. */

export type { HandoffStatus };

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

function accHome(): string {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

function withDb<T>(operation: HandoffReadMeasurement['operation'], fn: (db: AccDatabase) => T, fallback: T): T {
  return measureHandoffRead(operation, (state) => {
    const file = path.join(accHome(), 'acc.db');
    if (!existsSync(file)) {
      state.fallback = true;
      return fallback;
    }
    state.connections++;
    const db = openDatabase(file);
    try {
      return fn(db);
    } catch {
      state.fallback = true;
      return fallback;
    } finally {
      closeDatabase(db);
    }
  });
}

function freshen(operation: HandoffIngestMeasurement['operation']): void {
  try {
    measureHandoffIngest(operation, () => ingestNow({ autoPrune: false }));
  } catch {
    // The spool may be locked by a CLI run. Read what is stored.
  }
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
export function readSessionHandoff(sessionId: string, workspaceId: string): HandoffCard {
  freshen('handoff.session');
  return withDb<HandoffCard>(
    'handoff.session',
    (db) => {
      if (!handoffSettings(db, workspaceId).enabled) return { state: 'off', workspace: workspaceId };
      const row = handoffOfSession(db, sessionId);
      return row ? { state: 'ok', data: toCard(row), nowMs: Date.now() } : { state: 'none', workspace: workspaceId };
    },
    { state: 'none', workspace: workspaceId }
  );
}

/** The newest thread of a repo, for the repo page. */
export function readRepoHandoff(workspaceId: string): HandoffCard {
  freshen('handoff.repo');
  return withDb<HandoffCard>(
    'handoff.repo',
    (db) => {
      if (!handoffSettings(db, workspaceId).enabled) return { state: 'off', workspace: workspaceId };
      const row = listHandoffs(db, { workspaceId })[0];
      return row ? { state: 'ok', data: toCard(row), nowMs: Date.now() } : { state: 'none', workspace: workspaceId };
    },
    { state: 'none', workspace: workspaceId }
  );
}

export interface ThreadsData {
  nowMs: number;
  threads: HandoffCardData[];
}

/** Every thread, newest first. The page puts the open ones (not ended) on top. */
export function readThreads(): ThreadsData {
  freshen('handoff.threads');
  return withDb<ThreadsData>(
    'handoff.threads',
    (db) => ({
      nowMs: Date.now(),
      threads: listHandoffs(db)
        .filter((row) => handoffSettings(db, row.workspaceId).enabled)
        .map(toCard),
    }),
    { nowMs: Date.now(), threads: [] }
  );
}

export interface HandoffSwitches {
  /** Global switches. `inject` follows the global row, then `defaults.inject` (off). */
  enabled: boolean;
  inject: boolean;
  /** Tool that writes the narrative for `acc handoff write --summarize`. */
  summarizeTool: 'kiro' | 'cursor' | 'off';
  repos: { workspace: string; enabled: boolean; inject: boolean }[];
}

export function readHandoffSwitches(): HandoffSwitches {
  return withDb<HandoffSwitches>(
    'handoff.switches',
    (db) => {
      const rows = listHandoffSettings(db);
      const global = rows[0]?.global;
      return {
        enabled: global?.enabled !== false,
        // No global row: show the real default (`defaults.inject`, off unless the owner turned it on).
        inject: global?.inject ?? configInjectDefault(),
        summarizeTool: global?.summarizeTool ?? 'kiro',
        repos: rows.map((row) => ({ workspace: row.workspaceId, enabled: row.enabled, inject: row.inject })),
      };
    },
    { enabled: true, inject: false, summarizeTool: 'kiro', repos: [] }
  );
}
