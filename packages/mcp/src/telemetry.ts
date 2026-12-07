import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { closeDatabase, logMcpCall, mapWorkspace, openDatabase } from '@acc/db';

export interface CallRecord {
  tool: string;
  args: Record<string, unknown> | undefined;
  result: unknown;
  clientName?: string;
  clientVersion?: string;
  cwd: string;
  durationMs: number;
  ts: number;
}

function accHome(): string {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

export function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

/** The machine telemetry switch: `acc telemetry on` writes this flag file, `acc telemetry off` and the Privacy switch remove it. */
export function telemetryOn(): boolean {
  return existsSync(path.join(accHome(), 'telemetry.on'));
}

/** Ids of the rules or skills a tool result carries, for the mcp_calls row (spec-phase1 §12). */
export function artifactIdsOf(tool: string, args: Record<string, unknown> | undefined, result: unknown): string[] {
  const value = result as { rules?: { id?: string }[]; name?: string; id?: string; error?: string } | null;
  if (!value || typeof value !== 'object' || value.error) return [];
  if (tool === 'get_rules') return (value.rules ?? []).map((rule) => rule.id).filter((id): id is string => typeof id === 'string');
  if (tool === 'get_skill') return value.name ? [value.name] : [];
  if (tool === 'get_prompt') return value.id ? [value.id] : [];
  return [];
}

/**
 * Record one tool call. Never throws and never blocks the tool: the agent must get its answer
 * even when the database is missing, locked or read-only. The database is only written when it
 * already exists (`acc init` creates it), so a bare MCP run does not create files in HOME.
 * Nothing is recorded while the telemetry switch is off.
 */
export function recordCall(call: CallRecord): void {
  try {
    if (!telemetryOn()) return;
    const file = dbFile();
    if (!existsSync(file)) return;
    const db = openDatabase(file);
    try {
      const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
      const mapped = mapWorkspace(call.cwd, rows);
      logMcpCall(db, {
        tool: call.tool,
        argKeys: Object.keys(call.args ?? {}),
        artifactIds: artifactIdsOf(call.tool, call.args, call.result),
        clientName: call.clientName,
        clientVersion: call.clientVersion,
        workspaceId: mapped?.workspace.id ?? null,
        durationMs: call.durationMs,
        ts: call.ts,
      });
    } finally {
      closeDatabase(db);
    }
  } catch {
    // Telemetry is best effort.
  }
}
