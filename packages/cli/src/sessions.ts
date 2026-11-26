import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadMcpServers, loadRegistry, parseRule } from '@acc/core';
import { ingestSpool, openDatabase, pruneTelemetry, type IngestResult, type PruneResult } from '@acc/db';
import { readFileSync } from 'node:fs';
import { detectMachine, accHome, findAccRoot, readMachine } from './engine.js';
import { readTelemetryConfig, spoolDir } from './telemetry.js';

function accRootOrNull(): string | null {
  const known = readMachine()?.accPath;
  if (known && existsSync(path.join(known, 'acc.config.yaml'))) return known;
  try {
    return findAccRoot(process.cwd());
  } catch {
    return null;
  }
}

/** Which managed files hold a locked or critical rule (spec-phase1 §9.4). */
export function lockedPredicate(root: string | null): (workspaceId: string, relPath: string) => boolean {
  if (!root) return () => false;
  const ids = new Set<string>(['acc-bootstrap']);
  let anyLocked = false;
  try {
    for (const rule of loadRegistry(root).rules) {
      if (rule.critical || rule.locked) {
        ids.add(rule.id);
        anyLocked = true;
      }
    }
    const bootstrap = path.join(root, 'registry', 'bootstrap', 'acc-bootstrap.md');
    if (existsSync(bootstrap)) ids.add(parseRule(readFileSync(bootstrap, 'utf8'), 'registry/bootstrap/acc-bootstrap.md').id);
  } catch {
    // A broken registry must not stop ingest.
  }
  const patterns = [/^\.cursor\/rules\/acc\/(.+)\.mdc$/, /^\.kiro\/steering\/acc-(.+)\.md$/, /^\.claude\/rules\/acc\/(.+)\.md$/];
  return (_workspaceId, relPath) => {
    for (const pattern of patterns) {
      const match = pattern.exec(relPath);
      if (match?.[1]) return ids.has(match[1]);
    }
    // These files carry every rule, so editing them touches the locked ones too.
    return anyLocked && ['AGENTS.md', 'AGENTS.override.md', 'CLAUDE.local.md'].includes(relPath);
  };
}

export function ingestNow(options: { autoPrune?: boolean } = {}): IngestResult {
  const home = accHome();
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    const root = accRootOrNull();
    const machine = readMachine() ?? detectMachine(root ?? process.cwd());
    const servers = root ? loadMcpServers(root).map((server) => server.id) : [];
    return ingestSpool(db, {
      spoolDir: spoolDir(),
      machineId: machine.machineId,
      memberId: machine.memberId,
      accServerNames: servers.length > 0 ? servers : ['acc'],
      isLocked: lockedPredicate(root),
      retentionDays: readTelemetryConfig().retentionDays,
      autoPrune: options.autoPrune,
      stateDir: home,
    });
  } finally {
    db.$sqlite.close();
  }
}

export function pruneNow(options: { all?: boolean } = {}): PruneResult {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    return pruneTelemetry(db, { all: options.all, days: readTelemetryConfig().retentionDays });
  } finally {
    db.$sqlite.close();
  }
}

export function formatIngest(result: IngestResult): string {
  const parts = [`${result.events} events`, `${result.sessions} new sessions`];
  if (result.duplicates) parts.push(`${result.duplicates} duplicates skipped`);
  if (result.malformed) parts.push(`${result.malformed} malformed lines skipped`);
  if (result.droppedUnregistered) parts.push(`${result.droppedUnregistered} events from unregistered folders dropped`);
  if (result.spoolOverflow) parts.push('spool overflow: oldest files removed');
  if (result.matchedMcpCalls) parts.push(`${result.matchedMcpCalls} MCP calls matched`);
  return `ingested ${parts.join(', ')}`;
}
