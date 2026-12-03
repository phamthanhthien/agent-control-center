import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { resolveArchifyFile } from '@acc/cli';
import { rejectNonLocal } from '@/lib/server/local';

/**
 * Serves the Archify diagrams built into `<ACC_HOME>/archify/repos/` and nothing else: `resolveArchifyFile` accepts one plain
 * `.html` name at the top of that folder. The diagram is a standalone page with its own script, so the response carries a CSP
 * that allows inline script and style but no network, and only this site may frame it. Local requests only, never cached.
 */
export async function GET(request: Request, context: { params: Promise<{ file: string }> }) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const { file } = await context.params;
  const resolved = resolveArchifyFile(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), file);
  if (!resolved) return new Response('Not found', { status: 404 });
  return new Response(await readFile(resolved), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy':
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src blob: data:; connect-src blob: data:; worker-src blob:; frame-ancestors 'self'",
    },
  });
}
