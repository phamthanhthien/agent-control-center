import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { loadMcpServers } from '@acc/core';
import { findAccRoot } from '@acc/cli';
import { DetailFallback } from '@/components/page-fallback';

export default function McpPage() {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">MCP and hooks</h1>
      <p className="text-sm text-muted-foreground">
        Sync merges these into .cursor/mcp.json, .kiro/settings/mcp.json, .mcp.json, and .codex/config.toml without removing servers you added yourself.
      </p>
      <Suspense fallback={<DetailFallback />}>
        <McpSources />
      </Suspense>
    </main>
  );
}

async function McpSources() {
  await connection();
  const root = findAccRoot(process.cwd());
  const serversFile = path.join(root, 'registry', 'mcp', 'servers.yaml');
  const hookFile = path.join(root, 'registry', 'hooks', 'session-start.json');
  const servers = existsSync(serversFile) ? readFileSync(serversFile, 'utf8') : '';
  const hook = existsSync(hookFile) ? readFileSync(hookFile, 'utf8') : '';
  const names = loadMcpServers(root).map((server) => server.id);
  return (
    <>
      <section>
        <h2 className="text-sm font-semibold">registry/mcp/servers.yaml</h2>
        <pre className="mt-2 overflow-auto rounded-md border bg-card p-3 text-xs">{servers}</pre>
      </section>
      <section>
        <h2 className="text-sm font-semibold">registry/hooks/session-start.json</h2>
        <pre className="mt-2 overflow-auto rounded-md border bg-card p-3 text-xs">{hook}</pre>
      </section>
      <p className="text-xs text-muted-foreground">Loaded servers: {names.join(', ') || 'none'}</p>
    </>
  );
}
