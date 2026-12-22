/*
 * Payloads of the ACP routes (/api/v1/acp/*): the Agents page of apps/dashboard. Types only, so browser code can import this
 * file without Node modules. The agent processes run in the server process; the CLI package, which owns @acc/acp, implements
 * AcpServices and the host injects it.
 */

import type { StreamRow } from '@acc/db';

export type { ContentFile, EventContent, StreamRow, StreamTurn, TimelineEvent, TimelineKind } from '@acc/db';

export type AcpDecision = 'allow_once' | 'allow_session' | 'reject';
export type AcpHostState = 'starting' | 'idle' | 'running' | 'waiting_permission' | 'stopped' | 'error';

/** An agent the new-session form and the composer can offer. */
export interface AcpAgentOption {
  id: string;
  label: string;
  /** The adapter target the agent writes into session rows (`claude-code` for the `claude` agent). */
  target: string;
  /** Null when the agent can start; otherwise why it cannot. */
  problem: string | null;
  /** True when ACC has never run this agent through ACP on this machine. */
  untested: boolean;
  /** True when the tool is switched off in Settings: listed so the picker can say so; it cannot start. */
  off?: boolean;
}

/** A registered workspace for the new-session form. */
export interface AcpWorkspaceOption {
  id: string;
  path: string;
  shortPath: string;
  branch: string | null;
  dirty: number | null;
}

export interface AcpParticipantRef {
  agent: string;
  label: string;
}

/** One row of the sessions list on the left of the Agents page. */
export interface AcpSessionItem {
  id: string;
  /** The adapter target of the session row (`claude-code`, `codex`...). */
  agent: string;
  /** The workspace id the row was recorded with (`acc:global` for a Global session). */
  workspace: string;
  /** The registered workspace id to show, whatever id the row was recorded with. */
  repo: string;
  title: string | null;
  status: string;
  startedAt: string;
  lastEventAt: string;
  /** True when this server process runs the agent, so the page can send prompts and stop it. */
  hosted: boolean;
  /** True when it ended because a server stopped, so Resume can load it again. */
  resumable: boolean;
  /** The branch the session works on: its worktree branch, else the branch checked out in its folder now. */
  branch: string | null;
  /** True when the session runs in its own git worktree. */
  worktree: boolean;
  participants: AcpParticipantRef[];
  kind: 'main' | 'child';
  parentId: string | null;
  depth: number;
  archivedAt: string | null;
}

/** Everything the Agents page needs before a session is chosen. */
export interface AcpPage {
  enabled: boolean;
  agents: AcpAgentOption[];
  offAgents: AcpAgentOption[];
  workspaces: AcpWorkspaceOption[];
  /** Main sessions newest first, each followed by its children; archived ones after them. */
  sessions: AcpSessionItem[];
  /** Live sessions per workspace id: the form defaults to a worktree when one already runs there. */
  liveByWorkspace: Record<string, number>;
  /** Models each agent answered with before, newest first. */
  recentModels: Record<string, string[]>;
}

/** One agent of a session. */
export interface AcpParticipant {
  agent: string;
  label: string;
  model: string | null;
  /** The models the agent offers when it has a choice; null otherwise. */
  models: { value: string; name: string }[] | null;
  live: boolean;
  state: AcpHostState | null;
  working: boolean;
  /** False for the agent that started the session. */
  joined: boolean;
}

/** An approval card. Titles and details were redacted when they were recorded. */
export interface AcpPermissionCard {
  id: string;
  sessionId: string;
  agentId: string | null;
  kind: string | null;
  title: string;
  detail: string | null;
  status: 'pending' | 'allowed' | 'rejected' | 'cancelled';
  decision: string | null;
  decidedBy: string | null;
  requestedAt: string;
}

export interface AcpQueueItem {
  agent: string;
  label: string;
  waitingFor: string | null;
  waitingLabel: string | null;
}

/** The live state of one session: host state, agents, cards. */
export interface AcpSessionState {
  id: string;
  status: string;
  /** What the agents are doing, when this server hosts them. */
  hostState: AcpHostState | null;
  participants: AcpParticipant[];
  /** The agent that answered last: the composer starts on it. */
  lastAgent: string | null;
  writer: string | null;
  queue: AcpQueueItem[];
  hosted: boolean;
  /** True when the last event is an open turn. */
  turnOpen: boolean;
  /** Open cards first, then the latest answered ones. */
  permissions: AcpPermissionCard[];
  resumable: boolean;
  /** How full the agent's context window got, in percent, when reported. */
  contextPct: number | null;
  edits: number;
  kind: 'main' | 'child';
  depth: number;
  readonly: boolean;
  /** Worktree branch when the session runs in its own worktree. */
  worktreeBranch: string | null;
}

export interface AcpPendingItem {
  /** A gateway call can originate outside an ACP chat. */
  gateway?: AcpPermissionCard;
  id: string;
  sessionId: string;
  title: string;
}

/** Pending cards over every ACP session, for the sidebar badge. */
export interface AcpApprovals {
  enabled: boolean;
  count: number;
  items: AcpPendingItem[];
}

export interface AcpRepoWorktree {
  path: string;
  shortPath: string;
  branch: string | null;
  main: boolean;
  live: number;
  dirty: number;
}

/** The state of one registered repository, for the new-session form. */
export interface AcpRepoDetails {
  id: string;
  path: string;
  shortPath: string;
  isRepo: boolean;
  branch: string | null;
  dirty: number;
  ahead: number | null;
  behind: number | null;
  upstream: string | null;
  branches: string[];
  worktrees: AcpRepoWorktree[];
  liveHere: number;
}

/** The models an agent offers, from a 24 hour cache. */
export interface AcpModelsAnswer {
  models: string[];
  at: number;
  failed: boolean;
}

export interface AcpActionResult {
  ok: boolean;
  message: string;
  sessionId?: string;
  agent?: string;
  queued?: boolean;
  waitingFor?: string | null;
}

export type AcpWorkspaceMode = 'current' | 'worktree' | 'existing';

export interface AcpStartInput {
  agent: string;
  workspaceId: string;
  prompt?: string;
  workspaceMode?: AcpWorkspaceMode;
  branch?: string;
  base?: string;
  folder?: string;
  model?: string;
  readOnly?: boolean;
}

export interface AcpPromptInput {
  sessionId: string;
  text: string;
  agent?: string;
  model?: string;
  readOnly?: boolean;
}

/** Rows of a session's timeline pushed by the stream. A row may come again with the same seq while it grows. */
export interface AcpRowsMessage {
  session: string;
  rows: StreamRow[];
}

/** The ACP side of the server. Each read resolves null when ACP is off or the item is unknown. */
export interface AcpServices {
  enabled(): boolean;
  page(): Promise<AcpPage>;
  state(id: string): AcpSessionState | null;
  approvals(): AcpApprovals;
  repo(workspaceId: string): Promise<AcpRepoDetails | null>;
  models(agent: string, refresh: boolean): Promise<AcpModelsAnswer>;
  start(input: AcpStartInput): Promise<AcpActionResult>;
  prompt(input: AcpPromptInput): Promise<AcpActionResult>;
  cancel(id: string): Promise<AcpActionResult>;
  stop(id: string): Promise<AcpActionResult>;
  resume(id: string): Promise<AcpActionResult>;
  answer(permissionId: string, decision: AcpDecision): Promise<AcpActionResult>;
  /** Agent processes this server runs now. While above 0 the server does not exit when idle. */
  liveHosts(): number;
  /** Stop every agent this server runs, so their sessions can be resumed later. */
  shutdown(): Promise<void>;
}
