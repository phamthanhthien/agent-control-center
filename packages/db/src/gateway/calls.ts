import type { AccDatabase } from '../client.js';

export interface GatewayCall {
  id: string;
  ts: string;
  workspaceId: string | null;
  sessionId: string | null;
  clientName: string | null;
  serverId: string;
  tool: string;
  access: 'read' | 'write' | 'destructive';
  decision: 'allow' | 'ask' | 'deny';
  decidedBy: 'policy' | 'session' | 'elicitation' | 'card' | 'timeout' | 'no-approver';
  permissionId: string | null;
  argsSummary: string | null;
  durationMs: number;
  isError: boolean;
  resultTokens: number;
}

export function recordGatewayCall(db: AccDatabase, row: GatewayCall): void {
  db.$sqlite
    .prepare(
      `INSERT INTO gateway_calls (id,ts,workspace_id,session_id,client_name,server_id,tool,access,decision,decided_by,permission_id,args_summary,duration_ms,is_error,result_tokens)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      row.id,
      row.ts,
      row.workspaceId,
      row.sessionId,
      row.clientName,
      row.serverId,
      row.tool,
      row.access,
      row.decision,
      row.decidedBy,
      row.permissionId,
      row.argsSummary,
      row.durationMs,
      Number(row.isError),
      row.resultTokens
    );
}

export function gatewayCalls(db: AccDatabase, filter: { sessionId?: string; workspaceId?: string | undefined; since?: string } = {}): GatewayCall[] {
  const conditions: string[] = [];
  const values: string[] = [];
  for (const [clause, value] of [
    ['session_id = ?', filter.sessionId],
    ['workspace_id = ?', filter.workspaceId],
    ['ts >= ?', filter.since],
  ] as const) {
    if (value !== undefined) {
      conditions.push(clause);
      values.push(value);
    }
  }
  const rows = db.$sqlite
    .prepare(
      `SELECT id,ts,workspace_id AS workspaceId,session_id AS sessionId,client_name AS clientName,server_id AS serverId,tool,access,decision,decided_by AS decidedBy,permission_id AS permissionId,args_summary AS argsSummary,duration_ms AS durationMs,is_error AS isError,result_tokens AS resultTokens FROM gateway_calls
 ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''} ORDER BY ts,rowid`
    )
    .all(...values) as unknown as GatewayCall[];
  return rows.map((row) => ({ ...row, isError: Boolean(row.isError) }));
}
