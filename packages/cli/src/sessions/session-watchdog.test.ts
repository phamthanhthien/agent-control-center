import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { sessionsAlertsCommand, watchInterval } from './session-watchdog.js';

it('lists JSON and text alerts with workspace and open filters', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-cli-watchdog-'));
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    db.$sqlite.exec(
      'INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status) VALUES ' +
        "('first', 'kiro', 'shop', 'm', '2026-12-18', '2026-12-18', 'idle'), ('second', 'kiro', 'tools', 'm', '2026-12-18', '2026-12-18', 'idle');" +
        "INSERT INTO session_alerts VALUES ('a', 'first', 'stuck', 'stuck.open-turn', 'warn', '{}', '2026-12-18', '2026-12-18', NULL, NULL)," +
        "('b', 'second', 'looping', 'loop.guard-block', 'critical', '{}', '2026-12-18', '2026-12-18', '2026-12-18', 'auto');"
    );
    expect(JSON.parse(sessionsAlertsCommand(['--json'], home))).toHaveLength(2);
    expect(JSON.parse(sessionsAlertsCommand(['--open', '--workspace', 'shop', '--json'], home))).toMatchObject([{ sessionId: 'first' }]);
    expect(sessionsAlertsCommand(['--workspace=tools'], home)).toContain('closed\tcritical\tlooping\tloop.guard-block');
    expect(sessionsAlertsCommand(['--open', '--workspace=tools'], home)).toBe('No session alerts.');
    expect(() => sessionsAlertsCommand(['--workspace'], home)).toThrow('--workspace needs');
  } finally {
    closeDatabase(db);
    rmSync(home, { recursive: true, force: true });
  }
});

it('accepts seconds and minutes and rejects an invalid interval', () => {
  expect(watchInterval([])).toBe(30_000);
  expect(watchInterval(['--interval=2m'])).toBe(120_000);
  expect(watchInterval(['--interval', '5s'])).toBe(5_000);
  for (const args of [['--interval'], ['--interval=0'], ['--interval=-5s'], ['--interval=NaN'], ['--interval=99999999m']]) {
    expect(() => watchInterval(args)).toThrow('--interval needs');
  }
});
