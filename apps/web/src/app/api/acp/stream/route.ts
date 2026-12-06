import { acpHub, acpStreamResponse } from '@/features/console/server/acp-live';
import { rejectNonLocal } from '@/lib/server/local';

/**
 * Node runtime and never cached, like /api/live/stream. Server-Sent Events for ACP state: `approvals` (the cards that wait over
 * every ACP session) and, for each `?session=<id>[,<id>]`, `state` (cards and host state). Each is sent when it connects and
 * again only when it changes. Same content as /api/acp, which stays as the fallback while the stream is down.
 */
export async function GET(request: Request) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  return acpStreamResponse(request, acpHub());
}
