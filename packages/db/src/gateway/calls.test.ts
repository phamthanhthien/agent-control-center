import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  openDatabase,
  closeDatabase,
  gatewayCalls,
  recordGatewayCall,
  readSessionDetailCore,
  pruneTelemetry,
  purgeContent,
  type GatewayCall,
} from '../index.js';

it('shows audit rows in time order and purges sessions independently of the 90-day orphan window', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-audit-'));
  try {
    const file = path.join(home, 'acc.db');
    closeDatabase(openDatabase(file));
    const db = openDatabase(file);
    try {
      const now = Date.now();
      const ago = (days: number) => new Date(now - days * 86400000).toISOString();
      db.$sqlite
        .prepare(
          "INSERT INTO agent_sessions (id,target_id,workspace_id,machine_id,started_at,last_event_at,status) VALUES ('s','cursor','app','m',?,?,'ended')"
        )
        .run(ago(4), ago(1));
      const row: GatewayCall = {
        id: 'x',
        ts: ago(2),
        workspaceId: 'app',
        sessionId: 's',
        serverId: 'big',
        tool: 'read',
        clientName: null,
        decision: 'deny',
        access: 'write',
        decidedBy: 'policy',
        permissionId: null,
        argsSummary: null,
        durationMs: 1,
        isError: true,
        resultTokens: 4,
      };
      recordGatewayCall(db, row);
      recordGatewayCall(db, { ...row, id: 'y', ts: ago(3), tool: 'other' });
      for (const age of [89, 91]) recordGatewayCall(db, { ...row, id: String(age), ts: ago(age), sessionId: null });
      const detail = await readSessionDetailCore(db, home, 's', now);
      expect(detail?.turns[0]?.events).toMatchObject([
        { name: 'call_tool big/other' },
        { name: 'call_tool big/read', ok: false, detail: 'write / deny / policy' },
      ]);
      expect(gatewayCalls(db, { workspaceId: 'app', since: ago(2) })).toEqual([row]);
      pruneTelemetry(db, { now });
      expect(gatewayCalls(db).map((c) => c.id)).toEqual(['89', 'y', 'x']);
      purgeContent(db, home, { sessionIds: ['s'] });
      expect(gatewayCalls(db).map((c) => c.id)).toEqual(['89']);
      pruneTelemetry(db, { all: true });
      expect(gatewayCalls(db)).toEqual([]);
    } finally {
      closeDatabase(db);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
