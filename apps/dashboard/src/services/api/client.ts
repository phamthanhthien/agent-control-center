import { createBrowserClient, type BrowserClient } from '@acc/server-client/browser';

/** A response that was not 2xx. `code` is the server's `status` field when it sent one (`unavailable`, `not-running`). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let client: BrowserClient | null = null;

/** The typed same-origin client. The dev proxy (or the server serving the page) adds the credential. */
export function api(): BrowserClient {
  client ??= createBrowserClient(window.location.origin);
  return client;
}

/** Await a typed client call and return its JSON, or throw ApiError with the server's reason. */
export async function unwrap<T>(call: Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>): Promise<T> {
  const response = await call;
  if (response.ok) return (await response.json()) as T;
  let code: string | null = null;
  let message = `Request failed (${response.status})`;
  try {
    const body = (await response.json()) as { status?: unknown; error?: unknown };
    if (typeof body.status === 'string') code = body.status;
    if (typeof body.error === 'string') message = body.error;
  } catch {
    // Not JSON: keep the generic message.
  }
  throw new ApiError(response.status, code, message);
}
