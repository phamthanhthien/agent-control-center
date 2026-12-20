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

/** Ids of the rules, skills and agents a tool result carries, for the mcp_calls row. */
export function artifactIdsOf(tool: string, args: Record<string, unknown> | undefined, result: unknown): string[] {
  const value = result as {
    rules?: { id?: string }[];
    hits?: { id?: string }[];
    skills?: { name?: string }[];
    name?: string;
    id?: string;
    error?: string;
  } | null;
  if (!value || typeof value !== 'object' || value.error) return [];
  const strings = (items: (string | undefined)[]): string[] => items.filter((id): id is string => typeof id === 'string');
  if (tool === 'get_rules') return strings((value.rules ?? []).map((rule) => rule.id));
  // `ids` asks for several skills: the entries that were found carry a name, an unknown one only carries `error`.
  if (tool === 'get_skill') return Array.isArray(value.skills) ? strings(value.skills.map((skill) => skill.name)) : value.name ? [value.name] : [];
  if (tool === 'get_prompt' || tool === 'get_agent') return value.id ? [value.id] : [];
  // The ids a search offered. They are not counted as use: only get_rules, get_skill and get_prompt are (`lastUsedArtifacts`).
  if (tool === 'find_skill' || tool === 'find_rule' || tool === 'find_agent') return Array.isArray(value.hits) ? strings(value.hits.map((hit) => hit.id)) : [];
  return [];
}

/**
 * Record one tool call. Never throws and never blocks the tool: the agent must get its answer
 * even when the database is missing, locked or read-only. The database is only written when it
 * already exists (`acc init` creates it), so a bare MCP run does not create files in HOME.
 * Nothing is recorded while the telemetry switch is off.
 */
export function recordCall(call: CallRecord): void {
  recordCallRow(callRow(call));
}

/** What a telemetry row keeps of a call: argument names and artifact ids, never values or results. */
import { heuristicEstimator } from '@acc/core';
export interface CallRow {
  resultTokens?: number;
  tool: string;
  argKeys: string[];
  artifactIds: string[];
  clientName?: string;
  clientVersion?: string;
  cwd: string;
  durationMs: number;
  ts: number;
}

export function callRow(call: CallRecord): CallRow {
  return {
    tool: call.tool,
    resultTokens: heuristicEstimator.estimate(JSON.stringify(call.result) ?? ''),
    argKeys: Object.keys(call.args ?? {}),
    artifactIds: artifactIdsOf(call.tool, call.args, call.result),
    clientName: call.clientName,
    clientVersion: call.clientVersion,
    cwd: call.cwd,
    durationMs: call.durationMs,
    ts: call.ts,
  };
}

/** Write one telemetry row. The local server runs this for calls it receives; it never throws. */
export function recordCallRow(row: CallRow): void {
  try {
    if (!telemetryOn()) return;
    const file = dbFile();
    if (!existsSync(file)) return;
    const db = openDatabase(file);
    try {
      const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
      const mapped = mapWorkspace(row.cwd, rows);
      logMcpCall(db, {
        tool: row.tool,
        ...(row.resultTokens !== undefined ? { resultTokens: row.resultTokens } : {}),
        argKeys: row.argKeys,
        artifactIds: row.artifactIds,
        clientName: row.clientName,
        clientVersion: row.clientVersion,
        workspaceId: mapped?.workspace.id ?? null,
        durationMs: row.durationMs,
        ts: row.ts,
      });
    } finally {
      closeDatabase(db);
    }
  } catch {
    // Telemetry is best effort.
  }
}
