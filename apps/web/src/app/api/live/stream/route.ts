import { rejectNonLocal } from '@/lib/server/local';
import { liveHub } from '@/lib/server/live/hub';
import { liveStreamResponse } from '@/lib/server/live/stream';

/**
 * Node runtime and never cached: `runtime` and `dynamic` route segment configs are rejected under `cacheComponents` (next.config.ts),
 * where Route Handlers run on Node and read the Request, which makes them dynamic. The response also sends `no-cache`.
 *
 * Server-Sent Events for the sessions pages. `?session=<id>` streams `event` (new timeline rows) and `session` (that
 * session changed) with `Last-Event-ID` resume; without it, `session` tells the list that something changed. Carries no
 * more than the page shows; content is redacted when recorded, as on the page.
 */
export async function GET(request: Request) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  return liveStreamResponse(request, liveHub());
}
