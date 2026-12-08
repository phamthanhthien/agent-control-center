import { readHistory } from '@/features/console/server/changes';
import { rejectNonLocal } from '@/lib/server/local';

const ID = /^[\w-]{1,64}$/;

/** Commits made in the session folder since the base of its diff, newest first. Local requests only. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const { id } = await context.params;
  if (!ID.test(id)) return Response.json({ message: 'Invalid session id' }, { status: 400 });
  const result = await readHistory(id);
  return result.ok
    ? Response.json({ commits: result.commits }, { headers: { 'cache-control': 'no-store' } })
    : Response.json({ message: result.message }, { status: 404, headers: { 'cache-control': 'no-store' } });
}
