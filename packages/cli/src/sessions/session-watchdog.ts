import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WATCHDOG_ACTIONS, isWatchdogActionMode, loadWatchdogSettings } from '@acc/core';
import {
  closeDatabase,
  evaluateWatchdog,
  getWorkspaceWatchdogActions,
  listSessionAlerts,
  listWorkspaceWatchdogActions,
  openDatabase,
  setWorkspaceWatchdogActions,
  withIngestLock,
} from '@acc/db';
import { serverStatus } from '@acc/server/control';
import { flagValues, parseArgs } from '../args.js';
import { accHome } from '../commands/engine.js';
import { ingestNow } from './sessions.js';

export function sessionsAlertsCommand(args: string[], home = accHome()): string {
  const parsed = parseArgs(args, ['workspace']);
  const workspaceId = flagValues(parsed, 'workspace')[0];
  if (parsed.flags.workspace && !workspaceId) throw new Error('--workspace needs a workspace id');
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    const alerts = listSessionAlerts(db, { open: parsed.flags.open === true, workspaceId });
    if (parsed.flags.json === true) return JSON.stringify(alerts, null, 2);
    if (!alerts.length) return 'No session alerts.';
    return alerts
      .map((row) => [row.closedAt ? 'closed' : 'open', row.severity, row.kind, row.reason, row.workspaceId, row.sessionId, row.lastSeenAt].join('\t'))
      .join('\n');
  } finally {
    closeDatabase(db);
  }
}

/**
 * `acc sessions actions [off|nudge|nudge-then-stop] [--workspace <id>] [--json]`: what the watchdog may do to a flagged session
 * the ACC server hosts. Without a mode it lists the workspaces (or shows one); with a mode it sets it for one workspace.
 */
export function sessionsActionsCommand(args: string[], home = accHome()): string {
  const parsed = parseArgs(args, ['workspace']);
  const workspaceId = flagValues(parsed, 'workspace')[0];
  if (parsed.flags.workspace && !workspaceId) throw new Error('--workspace needs a workspace id');
  const [mode, ...extra] = parsed.positional;
  const json = parsed.flags.json === true;
  if (extra.length || Object.keys(parsed.flags).some((name) => name !== 'workspace' && name !== 'json')) {
    throw new Error('Usage: acc sessions actions [' + WATCHDOG_ACTIONS.join('|') + '] [--workspace <id>] [--json]');
  }
  if (mode !== undefined && !isWatchdogActionMode(mode)) throw new Error('Unknown mode "' + mode + '". Use ' + WATCHDOG_ACTIONS.join(', ') + '.');
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    const known = listWorkspaceWatchdogActions(db);
    if (workspaceId && !known.some((item) => item.workspaceId === workspaceId)) throw new Error('Unknown workspace "' + workspaceId + '".');
    if (mode !== undefined) {
      if (!workspaceId) throw new Error('--workspace <id> is required to set a mode.');
      setWorkspaceWatchdogActions(db, workspaceId, mode);
    }
    const rows = workspaceId ? [{ workspaceId, mode: getWorkspaceWatchdogActions(db, workspaceId) }] : known;
    if (json) return JSON.stringify(rows, null, 2);
    if (!rows.length) return 'No workspaces.';
    const lines = rows.map((row) => row.workspaceId + '\t' + row.mode);
    if (mode !== undefined) lines.push('Actions run in the ACC server and only on sessions it hosts.');
    return lines.join('\n');
  } finally {
    closeDatabase(db);
  }
}
export function watchInterval(args: string[]): number {
  const { flags, positional } = parseArgs(args, ['interval']);
  const raw = Array.isArray(flags.interval) ? flags.interval[0] : flags.interval ? '' : '30s';
  const match = /^([1-9]\d*)(s|m)?$/.exec(raw ?? '');
  const ms = Number(match?.[1]) * (match?.[2] === 'm' ? 60_000 : 1000);
  if (positional.length || Object.keys(flags).some((name) => name !== 'interval') || !Number.isFinite(ms) || ms > 2_147_483_647) {
    throw new Error('--interval needs a positive duration such as 30s or 2m');
  }
  return ms;
}

export async function sessionsWatchCommand(args: string[]): Promise<void> {
  const interval = watchInterval(args);
  const home = accHome();
  const server = await serverStatus(home);
  if (server.running) throw new Error('The ACC server is running the session watchdog. Use acc sessions alerts to read its results.');
  const db = openDatabase(path.join(home, 'acc.db'));
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    while (!abort.signal.aborted) {
      const { settings, error } = loadWatchdogSettings(home);
      if (!settings) throw new Error(error ?? 'Session watchdog is disabled in watchdog.json.');
      const result = withIngestLock(home, () => {
        ingestNow({ autoPrune: false, handoff: 'never', memory: 'never' });
        return evaluateWatchdog(db, Date.now(), { home, settings });
      });
      if (result.ran && result.value.opened + result.value.closed > 0) {
        process.stdout.write('Session alerts: ' + result.value.opened + ' opened, ' + result.value.closed + ' closed\n');
      }
      await delay(interval, undefined, { signal: abort.signal });
    }
  } catch (error) {
    if (!abort.signal.aborted) throw error;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    closeDatabase(db);
  }
}
