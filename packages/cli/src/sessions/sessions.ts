import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadMcpServers, loadRegistry, parseRule } from '@acc/core';
import {
  computeHandoffs,
  ingestContent,
  ingestRecallSpool,
  purgeTrash,
  fillNativeSessionMeta,
  ingestSpool,
  openDatabase,
  pruneContent,
  pruneTelemetry,
  writeContentRoots,
  type ContentIngestResult,
  type IngestResult,
  type PruneResult,
  type PurgeResult,
} from '@acc/db';
import { readFileSync } from 'node:fs';
import { detectMachine, accHome, resolveAccRoot, readMachine } from '../commands/engine.js';
import { kickMemoryExtraction } from '../memory/memoryExtract.js';
import { readTelemetryConfig, spoolDir } from '../hooks/telemetry.js';
import { accBinPath } from '../accBin.js';

/** The CLI entry the hooks start for `acc handoff tick`. */
export function accEntry(): string {
  return accBinPath();
}

function accRootOrNull(): string | null {
  try {
    return resolveAccRoot(process.cwd());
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

export type FullIngestResult = IngestResult & {
  content: ContentIngestResult;
  contentPruned: PurgeResult | null;
  handoffs: { updated: number; removed: number } | null;
};

/**
 * Metadata first (it creates the sessions), then session content, then the once-a-day retention for both
 * (metadata 180 days, content 30 days).
 */
export function ingestNow(
  options: { autoPrune?: boolean; handoff?: 'auto' | 'always' | 'never'; memory?: 'auto' | 'always' | 'never' } = {}
): FullIngestResult {
  const home = accHome();
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    const root = accRootOrNull();
    const machine = readMachine() ?? detectMachine(root ?? process.cwd());
    const servers = root ? loadMcpServers(root).map((server) => server.id) : [];
    const meta = ingestSpool(db, {
      spoolDir: spoolDir(),
      machineId: machine.machineId,
      memberId: machine.memberId,
      accServerNames: servers.length > 0 ? servers : ['acc'],
      isLocked: lockedPredicate(root),
      retentionDays: readTelemetryConfig().retentionDays,
      autoPrune: options.autoPrune,
      stateDir: home,
    });
    // Hooks carry no chat title: copy title and model from Kiro's own session files (best effort, read-only).
    try {
      fillNativeSessionMeta(db);
    } catch {
      // A missing or unreadable Kiro folder only leaves the title empty.
    }
    const content = ingestContent(db, { accHome: home, machineId: machine.machineId });
    // Deleted workspaces older than 30 days leave the trash for good.
    try {
      purgeTrash(home);
    } catch {
      // Tried again on the next ingest.
    }
    // What the hooks printed from memory at session start becomes recall log rows (docs/spec-memory.md §6.4).
    try {
      ingestRecallSpool(db, home, { machineId: machine.machineId });
    } catch {
      // The recall log must not stop ingest.
    }
    const contentPruned = meta.pruned ? pruneContent(db, home) : null;
    // Keep the hot path's list of content roots current with registered workspaces and their switches.
    try {
      writeContentRoots(db, home);
    } catch {
      // A read-only ACC_HOME only means the list stays as it was.
    }
    // Handoffs follow the data: recomputed when new events came in, always on the periodic tick (a quiet turn turns into an interrupted one with the clock).
    let handoffs: FullIngestResult['handoffs'] = null;
    const mode = options.handoff ?? 'auto';
    if (mode === 'always' || (mode === 'auto' && (meta.events > 0 || content.records > 0))) {
      try {
        handoffs = computeHandoffs(db, { accHome: home, tick: accEntry() });
      } catch {
        // A handoff problem must not stop ingest.
      }
    }
    // Memory extraction follows the data too: a session that ended, went quiet or ran an hour is read in the background (docs/spec-memory.md §4.2).
    const memoryMode = options.memory ?? 'auto';
    if (memoryMode === 'always' || (memoryMode === 'auto' && (meta.events > 0 || content.records > 0))) kickMemoryExtraction(db);
    return { ...meta, content, contentPruned, handoffs };
  } finally {
    db.$sqlite.close();
  }
}

export function pruneNow(options: { all?: boolean } = {}): PruneResult & { content: PurgeResult } {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    // Content first: its retention (30 days) is shorter, and `--all` must not leave content without metadata.
    const content = pruneContent(db, accHome(), { all: options.all });
    return { ...pruneTelemetry(db, { all: options.all, days: readTelemetryConfig().retentionDays }), content };
  } finally {
    db.$sqlite.close();
  }
}

export function formatIngest(result: IngestResult & { content?: ContentIngestResult }): string {
  const parts = [`${result.events} events`, `${result.sessions} new sessions`];
  if (result.duplicates) parts.push(`${result.duplicates} duplicates skipped`);
  if (result.malformed) parts.push(`${result.malformed} malformed lines skipped`);
  if (result.droppedUnregistered) parts.push(`${result.droppedUnregistered} events from unregistered folders dropped`);
  if (result.spoolOverflow) parts.push('spool overflow: oldest files removed');
  if (result.matchedMcpCalls) parts.push(`${result.matchedMcpCalls} MCP calls matched`);
  if (result.content && (result.content.records || result.content.dropped))
    parts.push(
      `${result.content.records} content records in ${result.content.sessions} sessions${result.content.dropped ? ` (${result.content.dropped} dropped)` : ''}`
    );
  return `ingested ${parts.join(', ')}`;
}
