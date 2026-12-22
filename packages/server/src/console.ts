/*
 * Payloads of the Console routes under /api/v1/acp/sessions/:id/* (Changes panel, Run dock, Children, Side chat, worktree
 * actions). Types only, so browser code can import this file without Node modules. The git, run and agent logic lives in the
 * CLI package, which owns @acc/acp; it implements ConsoleServices and the host injects it. The shapes mirror @acc/acp.
 */

import type { RunStatus, SideMessage, SideSessionItem } from '@acc/db';
import type { AcpHostState } from './acp.js';

/* ------------------------------------------------------------------------------------------------ changes */

export type ChangeStatus = 'A' | 'M' | 'D' | 'R';
export type ChangesBaseKind = 'worktree' | 'session-start' | 'head';

export interface ChangeFile {
  /** Path from the repository root, with `/` on every platform. */
  path: string;
  oldPath?: string;
  status: ChangeStatus;
  added: number | null;
  removed: number | null;
  binary: boolean;
  untracked: boolean;
  /** Turns (1-based) in which the agent edited this file. Empty when no edit event names it. */
  turns: number[];
  /** Git sees the change but no recorded edit does. */
  unknownTurn: boolean;
  /** The file already had uncommitted changes when the session started. */
  wasDirty: boolean;
}

export interface ChangesData {
  sessionId: string;
  baseKind: ChangesBaseKind;
  base: string;
  turns: number;
  files: ChangeFile[];
  /** The agent is mid-turn, so reverting and committing are held back. */
  busy: boolean;
  root: string;
  /** Editor URL scheme of the session's agent; null when none is known. */
  editor: string | null;
}

export type FileDiffData = { kind: 'diff'; text: string } | { kind: 'binary' } | { kind: 'sensitive' } | { kind: 'large'; lines: number };

export interface HistoryCommitData {
  sha: string;
  short: string;
  author: string;
  at: string;
  subject: string;
}

/** A read that either has data or a plain-text reason (answered as 404). */
export type ConsoleRead<T> = { ok: true; data: T } | { ok: false; message: string };

export interface ChangeActionResult {
  ok: boolean;
  message: string;
  errors?: string[];
  checkedBy?: 'commitlint' | 'built-in';
  sha?: string;
}

/* ------------------------------------------------------------------------------------------------ runs */

export interface RunCommandView {
  id: string;
  label: string;
  cmd: string;
  port: boolean;
  source: 'package.json' | 'run.json';
  timeoutMs: number | null;
}

export interface RunView {
  id: string;
  commandId: string;
  cmd: string;
  status: RunStatus;
  exitCode: number | null;
  signal: string | null;
  startedAt: string;
  endedAt: string | null;
  port: number | null;
  url: string | null;
  requestedBy: string;
}

export interface RunOutputPage {
  lines: string[];
  next: number;
  partial: string;
  reset: boolean;
}

export interface RunsPayload {
  runs: RunView[];
  /** Present with `?commands=1`. */
  commands?: RunCommandView[];
  warnings?: string[];
  /** Present with `?run=<id>`. */
  output?: RunOutputPage;
}

export interface RunActionResult {
  ok: boolean;
  message: string;
  runId?: string;
  /** Set by the failure-block action. */
  text?: string;
}

/* ------------------------------------------------------------------------------------------------ children, side chat */

export interface ChildInfo {
  id: string;
  agent: string;
  label: string;
  title: string | null;
  status: string;
  workspace: 'shared' | 'worktree';
  readonly: boolean;
  depth: number;
  branch: string | null;
  worktreeState: string | null;
  live: boolean;
  hosted: boolean;
  summary: string;
  files: number;
  lastEventAt: string;
}

export interface ParentInfo {
  id: string;
  title: string | null;
  agent: string;
  label: string;
}

export interface ChildrenPayload {
  children: ChildInfo[];
  parent: ParentInfo | null;
}

export interface SideChatItem extends SideSessionItem {
  /** This server runs the host of the chat right now. */
  open: boolean;
}

export interface SideChatList {
  chats: SideChatItem[];
}

export interface SideThread {
  id: string;
  parentId: string;
  agent: string;
  messages: SideMessage[];
  hostState: AcpHostState | null;
  working: boolean;
  failed: boolean;
}

export interface SideActionResult {
  ok: boolean;
  message: string;
  sideId?: string;
}

/* ------------------------------------------------------------------------------------------------ worktree */

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  baseRef: string;
  baseSha: string;
  state: string;
  exists: boolean;
  dirty: boolean;
  changed: string[];
  ahead: number;
  behind: number;
}

export interface WorktreeActionResult {
  ok: boolean;
  message: string;
  conflicts?: string[];
}

export interface MentionFiles {
  ok: boolean;
  message: string;
  files: string[];
}

/** The Console side of the server. Reads of an unknown session resolve `{ ok: false }` or null. */
export interface ConsoleServices {
  changes(sessionId: string): Promise<ConsoleRead<ChangesData>>;
  diff(sessionId: string, file: string, force: boolean): Promise<ConsoleRead<FileDiffData>>;
  history(sessionId: string): Promise<ConsoleRead<HistoryCommitData[]>>;
  revert(input: { sessionId: string; path: string }): Promise<ChangeActionResult>;
  commit(input: { sessionId: string; paths: string[]; message: string }): Promise<ChangeActionResult>;
  suggestCommit(input: { sessionId: string; paths: string[] }): Promise<{ subject: string }>;

  /** `commands` adds the commands of the folder; `run` and `after` add the output of one run. Null when the session has no folder. */
  runs(sessionId: string, query: { commands: boolean; run?: string; after?: number }): Promise<ConsoleRead<RunsPayload>>;
  startRun(input: { sessionId: string; commandId: string }): Promise<RunActionResult>;
  stopRun(input: { sessionId: string; runId: string }): Promise<RunActionResult>;
  restartRun(input: { sessionId: string; runId: string }): Promise<RunActionResult>;
  runFailure(input: { sessionId: string; runId: string }): Promise<RunActionResult>;

  children(sessionId: string): ChildrenPayload;
  /** How many children (and theirs) the sessions have, for the delete confirm. */
  countChildren(ids: string[]): number;

  sideChats(parentId: string): SideChatList;
  sideChat(sideId: string): SideThread | null;
  askSide(input: { parentId: string; sideId?: string; agent?: string; text: string }): Promise<SideActionResult>;
  closeSide(sideId: string): Promise<SideActionResult>;
  deleteSide(sideId: string): Promise<SideActionResult>;

  worktree(sessionId: string): Promise<WorktreeInfo | null>;
  keepWorktree(sessionId: string): Promise<WorktreeActionResult>;
  mergeWorktree(sessionId: string): Promise<WorktreeActionResult>;
  discardWorktree(input: { sessionId: string; discardChanges?: boolean; deleteBranch?: boolean }): Promise<WorktreeActionResult>;
  discardOrphanWorktree(input: { workspace: string; path: string; discardChanges?: boolean }): Promise<WorktreeActionResult>;
  mentionFiles(sessionId: string, query: string): Promise<MentionFiles>;
}
