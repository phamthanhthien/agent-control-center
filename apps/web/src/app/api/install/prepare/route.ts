import { buildPreview, prepareInstall } from '@acc/cli';
import { rejectNonLocal } from '@/lib/server/local';
import { stage } from '@/features/library/server/install-staging';

/** Total size of dropped files the route accepts. The reader enforces the real limits (5 MB per item, 500 files). */
const MAX_BODY = 70 * 1024 * 1024;

/**
 * Reads a pasted link or MCP JSON (`text`), or dropped files (`file` plus a matching `path` per file), and answers with the
 * preview. Nothing is installed here. Local requests only; local folder paths are not accepted from the browser.
 */
export async function POST(request: Request) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY) return Response.json({ ok: false, message: 'That is larger than 64 MB.' }, { status: 413 });
  try {
    const form = await request.formData();
    const text = form.get('text');
    const files = form.getAll('file').filter((item): item is File => typeof item !== 'string');
    const paths = form.getAll('path').map(String);
    const prepared =
      files.length > 0
        ? await prepareInstall({
            files: await Promise.all(files.map(async (file, index) => ({ name: paths[index] || file.name, data: Buffer.from(await file.arrayBuffer()) }))),
          })
        : await prepareInstall({ text: typeof text === 'string' ? text.slice(0, 20_000) : '' });
    stage(prepared.token, { kind: 'install', prepared });
    return Response.json({ ok: true, preview: buildPreview(prepared) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return Response.json({ ok: false, message: error instanceof Error ? error.message : 'Could not read it' }, { status: 422 });
  }
}
