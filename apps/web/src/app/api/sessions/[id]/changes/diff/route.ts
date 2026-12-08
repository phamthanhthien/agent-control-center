import { readFileDiffOf } from '@/features/console/server/changes';
import { rejectNonLocal } from '@/lib/server/local';

const ID = /^[\w-]{1,64}$/;

/**
 * The diff of one changed file: `?path=<repo-relative path>`, and `&force=1` to get the text of a binary or very large file
 * where there is one. The path must be one git lists as changed in the session folder and inside it, so this reads nothing else.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const { id } = await context.params;
  const params = new URL(request.url).searchParams;
  const file = params.get('path');
  if (!ID.test(id) || !file || file.length > 1024) return Response.json({ message: 'Invalid request' }, { status: 400 });
  const result = await readFileDiffOf(id, file, params.get('force') === '1');
  return result.ok
    ? Response.json(result.diff, { headers: { 'cache-control': 'no-store' } })
    : Response.json({ message: result.message }, { status: 404, headers: { 'cache-control': 'no-store' } });
}
