import { readChanges } from '@/features/console/server/changes';
import { rejectNonLocal } from '@/lib/server/local';

const ID = /^[\w-]{1,64}$/;

/**
 * The files a session changed in its folder: path, status, line counts, the turns that edited each file, and whether it was
 * already changed when the session started. Read from git on every call and never cached. Local requests only.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const { id } = await context.params;
  if (!ID.test(id)) return Response.json({ message: 'Invalid session id' }, { status: 400 });
  const result = await readChanges(id);
  return result.ok
    ? Response.json(result.data, { headers: { 'cache-control': 'no-store' } })
    : Response.json({ message: result.message }, { status: 404, headers: { 'cache-control': 'no-store' } });
}
