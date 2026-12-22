import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { sessionsActionsCommand, sessionsAlertsCommand, watchInterval } from './session-watchdog.js';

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

it('shows and sets the watchdog action mode per workspace', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-cli-watchdog-actions-'));
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    db.$sqlite.exec(
      "INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('shop', '/tmp/shop', 'local', 'off', '2026-12-19'), ('tools', '/tmp/tools', 'local', 'off', '2026-12-19')"
    );
    expect(sessionsActionsCommand([], home)).toBe('shop\toff\ntools\toff');
    expect(sessionsActionsCommand(['nudge', '--workspace', 'shop'], home)).toBe('shop\tnudge\nActions run in the ACC server and only on sessions it hosts.');
    expect(JSON.parse(sessionsActionsCommand(['--json'], home))).toEqual([
      { workspaceId: 'shop', mode: 'nudge' },
      { workspaceId: 'tools', mode: 'off' },
    ]);
    expect(sessionsActionsCommand(['--workspace=shop'], home)).toBe('shop\tnudge');
    expect(sessionsActionsCommand(['nudge-then-stop', '--workspace=tools'], home)).toContain('tools\tnudge-then-stop');
    expect(sessionsActionsCommand(['off', '--workspace', 'tools'], home)).toContain('tools\toff');
  } finally {
    closeDatabase(db);
    rmSync(home, { recursive: true, force: true });
  }
});

it('refuses a bad mode, a missing or unknown workspace and stray arguments', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-cli-watchdog-actions-'));
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    expect(sessionsActionsCommand([], home)).toBe('No workspaces.');
    db.$sqlite.exec("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('shop', '/tmp/shop', 'local', 'off', '2026-12-19')");
    expect(() => sessionsActionsCommand(['kill', '--workspace', 'shop'], home)).toThrow('Unknown mode "kill"');
    expect(() => sessionsActionsCommand(['nudge'], home)).toThrow('--workspace <id> is required');
    expect(() => sessionsActionsCommand(['nudge', '--workspace', 'nope'], home)).toThrow('Unknown workspace "nope"');
    expect(() => sessionsActionsCommand(['nudge', '--workspace'], home)).toThrow('--workspace needs');
    expect(() => sessionsActionsCommand(['nudge', 'extra', '--workspace', 'shop'], home)).toThrow('Usage: acc sessions actions');
    expect(() => sessionsActionsCommand(['--bogus'], home)).toThrow('Usage: acc sessions actions');
    expect(sessionsActionsCommand(['--workspace=shop'], home)).toBe('shop\toff');
  } finally {
    closeDatabase(db);
    rmSync(home, { recursive: true, force: true });
  }
});
