import { isAcpId } from './acp-input.js';

/* Request bodies and queries of the Console routes, checked before they reach the services. Pure, for tests. */

type Body = Record<string, unknown>;

const asBody = (value: unknown): Body | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Body) : null);
const RUN_COMMAND = /^[\w:.-]{1,40}$/;

/** A repo-relative path: not empty, at most 1024 characters, no NUL byte. */
export const isChangePath = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 1024 && !value.includes('\0');

function pathList(value: unknown, min: number): string[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > 2000) return null;
  return value.every(isChangePath) ? (value as string[]) : null;
}

export function parseRevert(raw: unknown): { path: string } | null {
  const body = asBody(raw);
  return body && isChangePath(body.path) ? { path: body.path } : null;
}

export function parseCommit(raw: unknown): { paths: string[]; message: string } | null {
  const body = asBody(raw);
  const paths = body ? pathList(body.paths, 1) : null;
  const message = body?.message;
  if (!paths || typeof message !== 'string' || message.length < 1 || message.length > 10_000) return null;
  return { paths, message };
}

export function parseSuggest(raw: unknown): { paths: string[] } | null {
  const body = asBody(raw);
  const paths = body ? pathList(body.paths, 0) : null;
  return paths ? { paths } : null;
}

export function parseStartRun(raw: unknown): { commandId: string } | null {
  const id = asBody(raw)?.commandId;
  return typeof id === 'string' && RUN_COMMAND.test(id) ? { commandId: id } : null;
}

/** `?commands=1&run=<id>&after=<n>`: null when `run` is not an id. */
export function parseRunsQuery(query: { commands?: string; run?: string; after?: string }): { commands: boolean; run?: string; after?: number } | null {
  if (query.run !== undefined && !isAcpId(query.run)) return null;
  const after = Number(query.after ?? '0');
  return {
    commands: query.commands === '1',
    ...(query.run ? { run: query.run } : {}),
    after: Number.isFinite(after) && after >= 0 ? Math.floor(after) : 0,
  };
}

export function parseSideAsk(raw: unknown): { sideId?: string; agent?: string; text: string } | null {
  const body = asBody(raw);
  if (!body) return null;
  const { sideId, agent, text } = body;
  if (typeof text !== 'string' || text.length < 1 || text.length > 8000 || !text.trim()) return null;
  if (sideId !== undefined && sideId !== null && !isAcpId(sideId)) return null;
  if (agent !== undefined && agent !== null && (typeof agent !== 'string' || !/^[a-z][\w-]{0,39}$/i.test(agent))) return null;
  return { ...(sideId ? { sideId: sideId as string } : {}), ...(agent ? { agent: agent as string } : {}), text };
}

export function parseDiscard(raw: unknown): { discardChanges: boolean; deleteBranch: boolean } | null {
  const body = raw === null || raw === undefined ? {} : asBody(raw);
  if (!body) return null;
  for (const key of ['discardChanges', 'deleteBranch']) if (body[key] !== undefined && typeof body[key] !== 'boolean') return null;
  return { discardChanges: body.discardChanges === true, deleteBranch: body.deleteBranch === true };
}

export function parseOrphan(raw: unknown): { workspace: string; path: string; discardChanges: boolean } | null {
  const body = asBody(raw);
  if (!body || typeof body.workspace !== 'string' || !body.workspace || body.workspace.length > 120 || !isChangePath(body.path)) return null;
  if (body.discardChanges !== undefined && typeof body.discardChanges !== 'boolean') return null;
  return { workspace: body.workspace, path: body.path, discardChanges: body.discardChanges === true };
}

/** `?ids=a,b`: 1 to 200 ids. Null otherwise. */
export function parseIdList(raw: string | undefined): string[] | null {
  const ids = raw ? raw.split(',').filter(Boolean) : [];
  return ids.length >= 1 && ids.length <= 200 && ids.every(isAcpId) ? [...new Set(ids)] : null;
}
