import { readCommands, readRunList, readRunOutput } from '@/features/console/server/runs';
import { rejectNonLocal } from '@/lib/server/local';

const ID = /^[\w-]{1,64}$/;
const NO_STORE = { 'cache-control': 'no-store' };

/**
 * The runs of a session for the Run dock. `?commands=1` adds the commands of the folder (it reads package.json), and
 * `?run=<id>&after=<n>` adds the output of that run from line n. Never cached. Local requests only.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const { id } = await context.params;
  if (!ID.test(id)) return Response.json({ message: 'Invalid session id' }, { status: 400 });
  const query = new URL(request.url).searchParams;
  const body: Record<string, unknown> = { runs: readRunList(id) };
  if (query.get('commands') === '1') {
    const found = await readCommands(id);
    if (!found) return Response.json({ message: 'This session has no folder on disk' }, { status: 404, headers: NO_STORE });
    Object.assign(body, found);
  }
  const run = query.get('run');
  if (run) {
    if (!ID.test(run)) return Response.json({ message: 'Invalid run id' }, { status: 400 });
    const after = Number(query.get('after') ?? '0');
    const output = readRunOutput(id, run, Number.isFinite(after) && after >= 0 ? Math.floor(after) : 0);
    if (output.ok) body.output = output.page;
  }
  return Response.json(body, { headers: NO_STORE });
}
