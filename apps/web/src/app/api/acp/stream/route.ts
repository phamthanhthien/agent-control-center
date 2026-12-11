import { acpHub, acpStreamResponse } from '@/features/console/server/acp-live';
import { rejectNonLocal } from '@/lib/server/local';
import { proxyApprovalsStream, rejectForeignOrigin } from '@/lib/server/live/proxy';

/**
 * Node runtime and never cached, like /api/live/stream. Server-Sent Events for ACP state: `approvals` (the cards that wait over
 * every ACP session) and, for each `?session=<id>[,<id>]`, `state` (cards and host state). Each is sent when it connects and
 * again only when it changes. Same content as /api/acp, which stays as the fallback while the stream is down.
 *
 * With ACC_READ_MODE=server the approvals-only stream (the sidebar badge, no ?session) comes from the local server through a
 * same-origin proxy; it falls back to this process's hub when the server does not answer.
 */
export async function GET(request: Request) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;
  const proxied = await proxyApprovalsStream(request);
  if (proxied) return proxied;
  return acpStreamResponse(request, acpHub());
}
