import type { AcpSessionState } from '@acc/server-client/browser';

/* Status chips of the Agents page, with apps/web's rules (features/console/components/agents-view.tsx). Pure, for tests. */

export type StatusTone = 'running' | 'error' | 'synced' | 'disabled';

/** The tone of a host state or a session row status. */
export function statusTone(status: string): StatusTone {
  if (status === 'running' || status === 'waiting_permission' || status === 'starting') return 'running';
  if (status === 'error') return 'error';
  if (status === 'idle') return 'synced';
  return 'disabled';
}

export type StatusLabel = 'acp_st_waiting' | 'acp_st_working' | 'acp_st_ready' | 'acp_st_starting' | 'acp_st_ended' | 'acp_st_error';

/** The status word of a session: what its agents do when this server hosts it, else what its row says. */
export function statusLabel(state: Pick<AcpSessionState, 'hostState' | 'status' | 'turnOpen'>): StatusLabel {
  if (state.hostState === 'waiting_permission') return 'acp_st_waiting';
  if (state.hostState === 'running') return 'acp_st_working';
  if (state.hostState === 'idle') return 'acp_st_ready';
  if (state.hostState === 'starting') return 'acp_st_starting';
  if (state.status === 'ended') return 'acp_st_ended';
  if (state.status === 'error') return 'acp_st_error';
  return state.turnOpen ? 'acp_st_working' : 'acp_st_ready';
}

/** True while the session can still take messages: not ended, and its host has not stopped or failed. */
export function isLive(state: Pick<AcpSessionState, 'status' | 'hostState'>): boolean {
  return state.status !== 'ended' && state.hostState !== 'stopped' && state.hostState !== 'error';
}

/** True while any agent of the session works, so Stop (cancel the turn) is offered. */
export function isWorking(state: Pick<AcpSessionState, 'hostState' | 'turnOpen'>): boolean {
  return state.hostState === 'running' || state.hostState === 'waiting_permission' || (state.hostState === null && state.turnOpen);
}
