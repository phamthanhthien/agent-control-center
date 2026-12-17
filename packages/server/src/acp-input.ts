import type { AcpDecision, AcpPromptInput, AcpStartInput, AcpWorkspaceMode } from './acp.js';

/* Request bodies of the ACP write routes, checked before they reach the agent host. Pure, for tests. */

/** Session and permission ids are ULIDs; agents and workspaces are short names. */
const ID = /^[\w-]{1,64}$/;
const AGENT = /^[a-z][\w-]{0,39}$/i;
const DECISIONS: readonly AcpDecision[] = ['allow_once', 'allow_session', 'reject'];
const MODES: readonly AcpWorkspaceMode[] = ['current', 'worktree', 'existing'];

export const isAcpId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);

type Body = Record<string, unknown>;

const asBody = (value: unknown): Body | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Body) : null);

/** Undefined when missing, null when present but not a string within `max` characters. */
function text(body: Body, key: string, max: number, min = 0): string | undefined | null {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > max || value.length < min) return null;
  return value;
}

function flag(body: Body, key: string): boolean | undefined | null {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  return typeof value === 'boolean' ? value : null;
}

export function parseStartInput(raw: unknown): AcpStartInput | null {
  const body = asBody(raw);
  if (!body) return null;
  const agent = text(body, 'agent', 40, 1);
  const workspaceId = text(body, 'workspaceId', 120, 1);
  const prompt = text(body, 'prompt', 20_000);
  const mode = text(body, 'workspaceMode', 20);
  const branch = text(body, 'branch', 200);
  const base = text(body, 'base', 200);
  const folder = text(body, 'folder', 1000);
  const model = text(body, 'model', 200, 1);
  const readOnly = flag(body, 'readOnly');
  if (!agent || !AGENT.test(agent) || !workspaceId) return null;
  if (prompt === null || mode === null || branch === null || base === null || folder === null || model === null || readOnly === null) return null;
  if (mode !== undefined && !MODES.includes(mode as AcpWorkspaceMode)) return null;
  return {
    agent,
    workspaceId,
    ...(prompt !== undefined ? { prompt } : {}),
    ...(mode !== undefined ? { workspaceMode: mode as AcpWorkspaceMode } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...(base !== undefined ? { base } : {}),
    ...(folder !== undefined ? { folder } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(readOnly ? { readOnly: true } : {}),
  };
}

export function parsePromptInput(sessionId: string, raw: unknown): AcpPromptInput | null {
  const body = asBody(raw);
  if (!body || !isAcpId(sessionId)) return null;
  const value = text(body, 'text', 20_000, 1);
  const agent = text(body, 'agent', 40, 1);
  const model = text(body, 'model', 200, 1);
  const readOnly = flag(body, 'readOnly');
  if (!value || !value.trim() || agent === null || model === null || readOnly === null) return null;
  if (agent !== undefined && !AGENT.test(agent)) return null;
  return {
    sessionId,
    text: value,
    ...(agent ? { agent } : {}),
    ...(model ? { model } : {}),
    ...(readOnly ? { readOnly: true } : {}),
  };
}

export function parseDecision(raw: unknown): AcpDecision | null {
  const decision = asBody(raw)?.decision;
  return typeof decision === 'string' && (DECISIONS as readonly string[]).includes(decision) ? (decision as AcpDecision) : null;
}

/** `?session=a,b`: at most 10 ids. Null when one is not an id. */
export function parseSessionList(raw: string | undefined): string[] | null {
  const ids = raw ? raw.split(',').filter(Boolean) : [];
  if (ids.length > 10 || !ids.every(isAcpId)) return null;
  return [...new Set(ids)];
}
