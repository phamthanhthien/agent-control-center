/*
 * Browser entry of the server client, for apps/dashboard. It holds no credential and imports no Node module:
 * the page talks to its own origin, and the dev proxy (or the server that serves the page) adds the bearer token.
 * Response types are inferred from the server's route table, so no schema is written twice.
 */
import { hc, type InferResponseType } from 'hono/client';
import type { AppType } from '@acc/server';

export type {
  DashboardServices,
  HookHealthReport,
  HookHealthRow,
  HookRowStatus,
  OverviewBudget,
  OverviewFeedItem,
  OverviewRepo,
  OverviewReport,
  OverviewRepoStatus,
} from '@acc/server/dashboard';

export type {
  AcpActionResult,
  AcpAgentOption,
  AcpApprovals,
  AcpDecision,
  AcpHostState,
  AcpModelsAnswer,
  AcpPage,
  AcpParticipant,
  AcpPermissionCard,
  AcpPromptInput,
  AcpQueueItem,
  AcpRepoDetails,
  AcpRepoWorktree,
  AcpRowsMessage,
  AcpSessionItem,
  AcpSessionState,
  AcpStartInput,
  AcpWorkspaceMode,
  AcpWorkspaceOption,
  ContentFile,
  EventContent,
  StreamRow,
  StreamTurn,
  TimelineEvent,
  TimelineKind,
} from '@acc/server/acp';

/** Typed client for the same-origin `/api/v1` routes. `origin` is the page origin, e.g. `window.location.origin`. */
export function createBrowserClient(origin: string, init?: { fetch?: typeof fetch }) {
  return hc<AppType>(origin, init?.fetch ? { fetch: init.fetch } : undefined);
}

export type BrowserClient = ReturnType<typeof createBrowserClient>;

/** One page of the Sessions list as GET /api/v1/sessions answers it. */
export type SessionsPageResponse = Exclude<InferResponseType<BrowserClient['api']['v1']['sessions']['$get'], 200>, { status: 'unavailable' }>;
export type SessionListRow = SessionsPageResponse['rows'][number];
export type SessionsQuery = Partial<Record<'page' | 'range' | 'repo' | 'tool' | 'feature' | 'status' | 'norules' | 'locked' | 'sub', string>>;
export type SessionsStampResponse = Exclude<InferResponseType<BrowserClient['api']['v1']['sessions']['stamp']['$get'], 200>, { status: 'unavailable' }>;
export type ShellResponse = InferResponseType<BrowserClient['api']['v1']['shell']['$get'], 200>;
export type IngestOnceResponse = InferResponseType<BrowserClient['api']['v1']['ingest']['once']['$post'], 200>;
