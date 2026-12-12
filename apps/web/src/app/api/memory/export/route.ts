import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { rejectNonLocal } from '@/lib/server/local';
import { closeDatabase, exportJson, exportMarkdown, openDatabase } from '@acc/db';
import { readViaServer } from '@/lib/server/read-mode';

/**
 * Download the memory export: `?format=json|md`, `?repo=<id>` for one repo, `?all=1` to include
 * archived ones. Forgotten memories are never exported. Local requests only. The handler reads the request, so it is dynamic.
 */
export async function GET(request: Request) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const url = new URL(request.url);
  const format = url.searchParams.get('format') === 'md' ? 'md' : 'json';
  const repo = url.searchParams.get('repo') || undefined;
  if (repo && !/^[A-Za-z0-9._-]{1,100}$/.test(repo)) return new Response('Invalid repo', { status: 400 });
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `acc-memory${repo ? `-${repo}` : ''}-${stamp}.${format === 'json' ? 'json' : 'md'}`;
  const all = url.searchParams.get('all') === '1';
  const served = await readViaServer<{ format: string; body: string }>((client) =>
    client.api.v1.memory.export.$get({ query: { format, ...(repo ? { repo } : {}), ...(all ? { all: '1' } : {}) } })
  );
  if (served && typeof served.body === 'string') return download(served.body, format, name);
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (!existsSync(file)) return new Response('No ACC database yet', { status: 404 });
  const db = openDatabase(file);
  try {
    const filter = { workspace: repo, includeInactive: all };
    const body = format === 'json' ? `${JSON.stringify(exportJson(db, filter), null, 2)}\n` : exportMarkdown(db, filter);
    return download(body, format, name);
  } finally {
    closeDatabase(db);
  }
}

function download(body: string, format: 'json' | 'md', name: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
