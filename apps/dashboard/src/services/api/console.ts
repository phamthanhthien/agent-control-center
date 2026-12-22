import { createConsoleClient, type ConsoleClient, type ConsoleReply } from '@acc/server-client/browser';
import { ApiError } from './client';

/*
 * The Console routes of the Agents page (/api/v1/acp/sessions/:id/changes, runs, children, side, worktree). The typed methods
 * come from `createConsoleClient`; a request that failed becomes an ApiError, a refusal of the action itself arrives in the
 * answer (`ok: false` with a message) and is left to the caller.
 */

let client: ConsoleClient | null = null;

/** The same-origin Console client. The dev proxy (or the server serving the page) adds the credential. */
export function consoleApi(): ConsoleClient {
  client ??= createConsoleClient(window.location.origin);
  return client;
}

/** The data of a reply, or an ApiError with the server's reason. */
export async function consoleData<T>(call: Promise<ConsoleReply<T>>): Promise<T> {
  const reply = await call;
  if (reply.ok) return reply.data;
  throw new ApiError(reply.status, null, reply.message);
}

/** Like `consoleData`, but a 404 (no such session, no worktree) is `null`. */
export async function consoleDataOrNull<T>(call: Promise<ConsoleReply<T>>): Promise<T | null> {
  const reply = await call;
  if (reply.ok) return reply.data;
  if (reply.status === 404) return null;
  throw new ApiError(reply.status, null, reply.message);
}

/**
 * The result of a write action as `{ ok, message, ... }`: the action's own refusal comes through unchanged, and a request that
 * failed (server down, 503, bad id) becomes `ok: false` with the reason, so a caller shows one kind of message.
 */
export async function consoleResult<T extends { ok: boolean; message: string }>(call: Promise<ConsoleReply<T>>): Promise<T | { ok: false; message: string }> {
  const reply = await call.catch((error: unknown) => ({ ok: false as const, status: 0, message: error instanceof Error ? error.message : 'Request failed' }));
  return reply.ok ? reply.data : { ok: false, message: reply.message };
}
