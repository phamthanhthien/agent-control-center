import { rejectNonLocal } from '@/lib/server/local';
import { readLiveStamp } from '@/lib/server/sessions';

/**
 * Cheap change probe for the sessions pages: ingests the spool and returns a stamp of the session list, or of one session
 * with `?session=<id>`. Carries no session content, so redact mode has nothing to hide here. Reading the request URL makes
 * the handler dynamic, so it is never cached.
 */
export async function GET(request: Request) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const id = new URL(request.url).searchParams.get('session') ?? undefined;
  const stamp = await readLiveStamp(id && /^[\w-]{1,64}$/.test(id) ? id : undefined);
  return Response.json({ stamp }, { headers: { 'Cache-Control': 'no-store' } });
}
