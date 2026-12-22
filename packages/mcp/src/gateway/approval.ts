import { gatewayDatabase } from './database.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gatewayDecisionFor, heuristicEstimator, readGatewayPolicy, type GatewayPolicy } from '@acc/core';
import { closeDatabase, contentStateOf, latestActiveSession, recordGatewayCall, type AccDatabase, type GatewayCall } from '@acc/db';
import { redactValue } from '@acc/hooks-runtime';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { mcpDb } from '../db-ops.js';
import { toolOf } from '../tools.js';

export interface ApprovalOptions {
  client?: Server;
  approvalMs?: number;
}
type Verdict = Pick<GatewayCall, 'decision' | 'decidedBy'> & { permissionId?: string; reason?: string; remember?: boolean };

export function summarizeArgs(args: Record<string, unknown>): string {
  return JSON.stringify(redactValue(args), (key, value: unknown) => (/token|key|secret|password|authorization/i.test(key) ? '[redacted]' : value)).slice(
    0,
    300
  );
}

async function ask(home: string, options: ApprovalOptions, row: GatewayCall, summary: string): Promise<Verdict> {
  const { serverId, tool, access, workspaceId } = row;
  const title = `${serverId}/${tool} (${access})`;
  const timeout = options.approvalMs ?? 300000;
  const client = options.client;
  const capability = client?.getClientCapabilities()?.elicitation;
  if (client && capability && (capability.form || !capability.url)) {
    try {
      const answer = await client.elicitInput(
        {
          mode: 'form',
          message: title + ' ' + summary,
          requestedSchema: {
            type: 'object',
            properties: { decision: { type: 'string', enum: ['Allow once', 'Allow for this session', 'Reject'] } },
            required: ['decision'],
          },
        },
        { timeout }
      );
      const value = answer.action === 'accept' ? answer.content?.decision : null;
      if (value === 'Allow once' || value === 'Allow for this session')
        return { decision: 'allow', decidedBy: 'elicitation', remember: value !== 'Allow once' };
      return { decision: 'deny', decidedBy: 'elicitation', reason: 'Approval rejected. Do not retry.' };
    } catch (error) {
      if (error instanceof Error && /timeout|timed out/i.test(error.message)) return { decision: 'ask', decidedBy: 'timeout', reason: 'Approval timed out.' };
      // Clients may advertise form support but reject the request as unsupported.
    }
  }
  if (!(await mcpDb(home, 'readBrokerBeat'))) {
    if (![serverId, tool, workspaceId ?? 'global'].every((value) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(value)))
      return { decision: 'ask', decidedBy: 'no-approver', reason: 'No approver available. Open the dashboard to review this request.' };
    const command = `acc gateway policy set ${serverId}/${tool} allow${workspaceId ? ' --workspace ' + workspaceId : ''}`;
    return { decision: 'ask', decidedBy: 'no-approver', reason: 'No approver available. The person can run ' + command };
  }
  const permissionId = await mcpDb(home, 'createPermission', {
    input: {
      sessionId: row.sessionId ?? 'gateway:' + row.id,
      toolCallId: row.id,
      title,
      kind: 'gateway',
      detail: summary,
      options: [
        { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'allow_always', name: 'Always allow in this session', kind: 'allow_always' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    },
  });
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const card = await mcpDb(home, 'getPermission', { id: permissionId });
    if (card?.status === 'allowed') return { decision: 'allow', decidedBy: 'card', permissionId, remember: card.decision === 'allow_session' };
    if (card?.status !== 'pending') return { decision: 'deny', decidedBy: 'card', permissionId, reason: 'Approval rejected. Do not retry.' };
    await sleep(Math.min(250, Math.max(0, end - Date.now())));
  }
  await mcpDb(home, 'cancelPermission', { id: permissionId, by: 'timeout' });
  return { decision: 'ask', decidedBy: 'timeout', permissionId, reason: 'Approval timed out.' };
}

export function connectionPolicy(file: string, options: ApprovalOptions) {
  const open = gatewayDatabase(file);
  const home = path.dirname(file);
  const grants = new Set<string>();
  function decide(policy: GatewayPolicy | null, workspace: string | undefined, server: string, tool: string, hints: Record<string, unknown> | null) {
    const { access, approval } = gatewayDecisionFor(policy, workspace, server, tool, hints);
    const key = JSON.stringify([workspace, server, tool, access]);
    const remembered = policy !== null && approval === 'ask' && grants.has(key);
    return { access, approval: remembered ? ('allow' as const) : approval, remembered, key };
  }
  async function run(
    workspace: string | undefined,
    server: string,
    tool: string,
    args: Record<string, unknown>,
    servers: string[],
    annotations: (db: AccDatabase) => Promise<Record<string, unknown> | null>,
    invoke: () => Promise<unknown>
  ) {
    const start = Date.now();
    const clientName = options.client?.getClientVersion()?.name ?? null;
    const row: GatewayCall = {
      id: randomUUID(),
      ts: new Date(start).toISOString(),
      workspaceId: workspace ?? null,
      sessionId: process.env.ACC_SESSION_ID || null,
      clientName,
      serverId: server,
      tool,
      access: 'write',
      decision: 'deny',
      decidedBy: 'policy',
      permissionId: null,
      argsSummary: null,
      durationMs: 0,
      isError: true,
      resultTokens: 0,
    };
    const db = open();
    const summary = summarizeArgs(args);
    async function execute(): Promise<unknown> {
      if (workspace) row.sessionId ??= latestActiveSession(db, workspace, toolOf(clientName ?? undefined).tool)?.sessionId ?? null;

      if (!servers.includes(server)) return { server, tool, refused: true, reason: 'Unknown or disabled gateway server: ' + server, approval: 'deny', servers };
      const hints = await annotations(db);
      const choice = decide(readGatewayPolicy(home), workspace, server, tool, hints);
      row.access = choice.access;
      const verdict: Verdict =
        choice.approval === 'ask' ? await ask(home, options, row, summary) : { decision: choice.approval, decidedBy: choice.remembered ? 'session' : 'policy' };
      row.decision = verdict.decision;
      row.decidedBy = verdict.decidedBy;
      row.permissionId = verdict.permissionId ?? null;
      if (verdict.decision !== 'allow')
        return { server, tool, refused: true, approval: verdict.decision, reason: verdict.reason ?? 'Denied by policy. Do not retry.' };
      if (verdict.remember) grants.add(choice.key);
      const result = await invoke();
      row.isError = !!(result && typeof result === 'object' && ('error' in result || ('isError' in result && result.isError)));
      return result;
    }
    try {
      const result = await execute().catch(() => {
        row.decision = 'ask';
        row.decidedBy = 'no-approver';
        return { server, tool, refused: true, approval: 'ask', reason: 'Could not complete the approval check.' };
      });
      row.durationMs = Date.now() - start;
      row.resultTokens = heuristicEstimator.estimate(JSON.stringify(result));
      if (workspace && contentStateOf(db, workspace) === 'on') row.argsSummary = summary;
      recordGatewayCall(db, row);
      return result;
    } finally {
      closeDatabase(db);
    }
  }
  return { run, decide, load: () => readGatewayPolicy(home) };
}
