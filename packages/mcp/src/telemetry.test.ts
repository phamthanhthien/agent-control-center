import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, listMcpCalls, openDatabase } from '@acc/db';
import { recordCall, telemetryOn } from './telemetry.js';

let home: string;
let previous: string | undefined;

const call = { tool: 'get_rules', args: {}, result: null, cwd: '/nowhere', durationMs: 1, ts: Date.now() };

async function loggedCalls(): Promise<number> {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    return (await listMcpCalls(db, {})).length;
  } finally {
    closeDatabase(db);
  }
}

beforeEach(() => {
  previous = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-mcp-telemetry-'));
  process.env.ACC_HOME = home;
  closeDatabase(openDatabase(path.join(home, 'acc.db')));
});

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
  rmSync(home, { recursive: true, force: true });
});

describe('recordCall and the telemetry switch', () => {
  it('records nothing while telemetry.on is missing (the default)', async () => {
    expect(telemetryOn()).toBe(false);
    recordCall(call);
    expect(await loggedCalls()).toBe(0);
  });

  it('records a call once telemetry.on exists', async () => {
    writeFileSync(path.join(home, 'telemetry.on'), '{}');
    expect(telemetryOn()).toBe(true);
    recordCall(call);
    expect(await loggedCalls()).toBe(1);
  });
});
