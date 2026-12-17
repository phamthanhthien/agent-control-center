import { openDatabase, type AccDatabase } from '@acc/db';

/*
 * Ownership of the ACP database connections.
 *
 * Decision: the ACP host (AcpHost with its recorder), the child broker and the run manager do not go through the local
 * server. Each one belongs to the process that owns the agent subprocess it serves (the dashboard, cc run or an MCP
 * connection), writes on every streamed update, and must keep working when no server is running. They share one open
 * point so the day the server takes over those writes there is a single place to change. The plain per-call tools of the
 * agent (run_command approval cards, child session reads) are not here: they go through mcpDb in @acc/mcp.
 */
export function openAcpDatabase(file: string): AccDatabase {
  return openDatabase(file);
}
