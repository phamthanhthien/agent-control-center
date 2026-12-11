import { existsSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { loadTools, toolEnabled, toolMcpArgs, toolMcpCommand, type ToolDef } from '@acc/core';
import { closeDatabase, openDatabase, readWorkspaceTools } from '@acc/db';
import { mcpDb } from './db-ops.js';
import { mcpModeOf } from './via-server.js';

/*
 * The gateway: `acc_search_tool` and `acc_call_tool` reach the MCP servers of tools that are marked `gateway: true` in
 * registry/tools (large servers whose tool list would fill every agent's context). Each call starts the server, asks it,
 * and closes it again. Small and common servers stay declared in the agents' own MCP files.
 */

const accHome = (): string => process.env.ACC_HOME ?? path.join(homedir(), '.acc');
const CALL_TIMEOUT_MS = 60_000;
const MAX_RESULTS = 20;

/** The gateway tools declared in the registry. They are all on or off per workspace by the stored switches. */
function declaredGatewayTools(root: string, workspaceId: string | undefined): ToolDef[] {
  if (!workspaceId) return [];
  return loadTools(root).filter((def) => def.mcp?.gateway === true);
}

/** Gateway tools that are on for a workspace. Without a workspace the gateway is empty. */
export function gatewayTools(root: string, workspaceId: string | undefined): ToolDef[] {
  const defs = declaredGatewayTools(root, workspaceId);
  if (defs.length === 0 || !workspaceId) return [];
  const file = path.join(accHome(), 'acc.db');
  let stored: Record<string, boolean> = {};
  if (existsSync(file)) {
    const db = openDatabase(file);
    try {
      stored = readWorkspaceTools(db, workspaceId);
    } finally {
      closeDatabase(db);
    }
  }
  return defs.filter((def) => toolEnabled(def, stored));
}

/** Same as gatewayTools, with the stored switches read through the local server (ACC_MCP_MODE=server) and directly otherwise. */
export async function gatewayToolsVia(root: string, workspaceId: string | undefined): Promise<ToolDef[]> {
  const defs = declaredGatewayTools(root, workspaceId);
  if (defs.length === 0 || !workspaceId) return [];
  if (mcpModeOf() !== 'server') return gatewayTools(root, workspaceId);
  const stored = await mcpDb(accHome(), 'workspaceTools', { workspaceId });
  return defs.filter((def) => toolEnabled(def, stored));
}

interface Connection {
  client: Client;
  close: () => Promise<void>;
}

async function connect(def: ToolDef): Promise<Connection> {
  const client = new Client({ name: 'agent-control-center-gateway', version: '0.0.0' });
  if (def.mcp?.url) {
    await client.connect(new StreamableHTTPClientTransport(new URL(def.mcp.url)));
  } else {
    const command = toolMcpCommand(def, accHome());
    if (!command) throw new Error(`${def.id} has no MCP command`);
    // The privacy variables of the tool go to its process; the SDK adds a small safe base environment of its own.
    await client.connect(new StdioClientTransport({ command, args: toolMcpArgs(def), env: def.privacy.env, stderr: 'ignore' }));
  }
  return { client, close: () => client.close() };
}

export interface FoundTool {
  server: string;
  tool: string;
  description: string;
  inputSchema: unknown;
}

function terms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(Boolean);
}

/** Tools of the enabled gateway servers whose name or description contains every word of `query`. An empty query lists them all (capped). */
export async function searchGatewayTools(
  defs: ToolDef[],
  query: string
): Promise<{ results: FoundTool[]; servers: string[]; errors: { server: string; error: string }[] }> {
  const words = terms(query);
  const results: FoundTool[] = [];
  const errors: { server: string; error: string }[] = [];
  for (const def of defs) {
    let connection: Connection | undefined;
    try {
      connection = await connect(def);
      const listed = await connection.client.listTools(undefined, { timeout: CALL_TIMEOUT_MS });
      for (const item of listed.tools) {
        const haystack = `${def.id} ${item.name} ${item.description ?? ''}`.toLowerCase();
        if (words.every((word) => haystack.includes(word)))
          results.push({ server: def.id, tool: item.name, description: item.description ?? '', inputSchema: item.inputSchema });
      }
    } catch (error) {
      errors.push({ server: def.id, error: error instanceof Error ? error.message : String(error) });
    } finally {
      await connection?.close().catch(() => undefined);
    }
  }
  return { results: results.slice(0, MAX_RESULTS), servers: defs.map((def) => def.id), errors };
}

/** Call one tool of an enabled gateway server. A server that is not in `defs` is refused: the gateway is not a way around the tool switches. */
export async function callGatewayTool(defs: ToolDef[], server: string, tool: string, args: Record<string, unknown> | undefined): Promise<unknown> {
  const def = defs.find((item) => item.id === server);
  if (!def) return { error: `Unknown or disabled gateway server: ${server}`, servers: defs.map((item) => item.id) };
  let connection: Connection | undefined;
  try {
    connection = await connect(def);
    const result = await connection.client.callTool({ name: tool, arguments: args ?? {} }, undefined, { timeout: CALL_TIMEOUT_MS });
    return { server, tool, isError: result.isError === true, content: result.content };
  } catch (error) {
    return { server, tool, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await connection?.close().catch(() => undefined);
  }
}
