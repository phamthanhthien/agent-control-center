import { readApprovals, readSessionState } from '@/features/console/server/agents';
import { rejectNonLocal } from '@/lib/server/local';

/**
 * Node runtime and never cached, like /api/live. What the Agents page and the sidebar badge poll: the approval cards that wait
 * over every ACP session, and with `?session=<id>` the cards and the host state of that session. Carries titles and short
 * summaries of requested actions, redacted when recorded.
 */
export async function GET(request: Request) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const session = new URL(request.url).searchParams.get('session');
  return Response.json({ approvals: readApprovals(), state: session ? readSessionState(session) : null }, { headers: { 'cache-control': 'no-store' } });
}
