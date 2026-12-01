import 'server-only';
import { headers } from 'next/headers';
import { assertLocalHost } from '@acc/cli';

/**
 * The one local-origin check of the dashboard. Server actions and route handlers are public HTTP endpoints, so each
 * exported action and each mutating handler calls this first, before it reads input or touches a file or the database.
 * Pass the `Request` in a route handler; a server action has none and reads the Host header of the current request.
 * Throws when the Host is not 127.0.0.1, localhost or ::1. The accepted list lives in `assertLocalHost` (@acc/cli).
 */
export async function assertLocalRequest(request?: Request): Promise<void> {
  assertLocalHost(request ? request.headers.get('host') : (await headers()).get('host'));
}

/** For route handlers: a 403 response when the request is not local, otherwise `null`. Call it first. */
export async function rejectNonLocal(request: Request): Promise<Response | null> {
  try {
    await assertLocalRequest(request);
    return null;
  } catch {
    return new Response('ACC only accepts requests from 127.0.0.1', { status: 403 });
  }
}
