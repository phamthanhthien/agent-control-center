import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { loadTools, readToolState, ToolRegistryError, toolEnabled, type ToolDef } from '@acc/core';
import { isNull } from 'drizzle-orm';
import { closeDatabase, openDatabase, readAllWorkspaceTools, workspaces } from '@acc/db';
import { accRoot } from '@/lib/server/catalog';
import { readViaServer } from '@/lib/server/read-mode';

export type ToolRow = {
  id: string;
  name: string;
  description: string;
  version: string;
  kinds: ToolDef['kinds'];
  defaultOn: boolean;
  install: { method: ToolDef['install']['method']; package: string | null };
  /** Version ACC recorded for this machine, or null when it is not installed. */
  installed: string | null;
  mcp: { target: string; transport: 'stdio' | 'http'; gateway: boolean } | null;
  /** Registered workspaces, with whether the tool is on there (no stored row means the registry default). */
  workspaces: { id: string; on: boolean }[];
};

export type ToolsData = { tools: ToolRow[]; workspaceCount: number; error: string | null };

/** Everything the Library Tools page shows. A registry file that fails validation becomes `error`, not a crash. */
export async function readToolsData(): Promise<ToolsData> {
  const served = await readViaServer<ToolsData>((client) => client.api.v1.library.tools.$get());
  if (served && Array.isArray(served.tools)) return { tools: served.tools, workspaceCount: served.workspaceCount, error: served.error };
  const home = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
  let defs: ToolDef[];
  try {
    defs = loadTools(accRoot());
  } catch (error) {
    if (error instanceof ToolRegistryError) return { tools: [], workspaceCount: 0, error: error.message };
    throw error;
  }
  const state = readToolState(home).tools;
  const stored: Record<string, Record<string, boolean>> = {};
  let ids: string[] = [];
  const file = path.join(home, 'acc.db');
  if (existsSync(file)) {
    const db = openDatabase(file);
    try {
      ids = (await db.select({ id: workspaces.id }).from(workspaces).where(isNull(workspaces.disabledAt))).map((row) => row.id).sort();
      for (const row of readAllWorkspaceTools(db)) (stored[row.workspaceId] ??= {})[row.toolId] = row.enabled;
    } finally {
      closeDatabase(db);
    }
  }
  const tools = defs.map<ToolRow>((def) => ({
    id: def.id,
    name: def.name,
    description: def.description,
    version: def.version,
    kinds: def.kinds,
    defaultOn: def.default,
    install: { method: def.install.method, package: def.install.package ?? null },
    installed: state[def.id]?.version ?? null,
    mcp: def.mcp
      ? {
          target: def.mcp.url ?? [def.mcp.command, ...def.mcp.args].filter(Boolean).join(' '),
          transport: def.mcp.url ? 'http' : 'stdio',
          gateway: def.mcp.gateway,
        }
      : null,
    workspaces: ids.map((id) => ({ id, on: toolEnabled(def, stored[id] ?? {}) })),
  }));
  return { tools, workspaceCount: ids.length, error: null };
}
