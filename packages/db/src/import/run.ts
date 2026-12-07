import type { AccDatabase } from '../client.js';
import { mapWorkspace } from '../sessions/ingest.js';
import {
  IMPORT_SOURCES,
  TempArea,
  defaultSourcePaths,
  newStats,
  type ImportSource,
  type ImportedSession,
  type ReaderContext,
  type ReaderStats,
  type SourcePaths,
} from './common.js';
import { readClaudeCode } from './claudeCode.js';
import { readCodex } from './codex.js';
import { readCursorCli } from './cursorCli.js';
import { readHermes } from './hermes.js';
import { readCursorIde } from './cursorIde.js';
import { readKiroCli } from './kiroCli.js';
import { readKiroIde } from './kiroIde.js';
import { UNASSIGNED_WORKSPACE, applyImportedUsage, writeImportedSession } from './write.js';

export interface ImportOptions {
  db: AccDatabase;
  accHome: string;
  machineId: string;
  memberId?: string;
  sources?: ImportSource[];
  /** Epoch ms. Conversations that ended before it are left out. */
  since?: number;
  /** Read and count, write nothing. */
  dryRun?: boolean;
  /** Import Claude thinking blocks and Codex reasoning summaries as `thought` content. Off by default. */
  withThinking?: boolean;
  /** Where the agents keep their history. Tests point these at fixtures. */
  paths?: SourcePaths;
  now?: number;
}

export interface SourceReport {
  /** Conversations found in the source. */
  found: number;
  /** Written (or, in a dry run, that would be). */
  imported: number;
  /** Already imported by an earlier run. */
  alreadyImported: number;
  /** Imported before usage was read, and given their token totals (or their sub-agent link) now. */
  usageBackfilled: number;
  /** Written sessions that are sub-agent runs (included in `imported`). */
  subagents: number;
  /** The same conversation, or one overlapping it in time and workspace, was captured by the hooks. */
  duplicatesOfHooks: number;
  skipped: Record<string, number>;
  errors: string[];
}

export interface ImportedRow {
  /** Session id in ACC. */
  id: string;
  source: ImportSource;
  target: string;
  surface: string;
  workspaceId: string;
  assigned: boolean;
  originPath: string | null;
  startedAt: string;
  endedAt: string;
  turns: number;
}

export interface ImportReport {
  dryRun: boolean;
  sources: Partial<Record<ImportSource, SourceReport>>;
  imported: number;
  alreadyImported: number;
  usageBackfilled: number;
  subagents: number;
  duplicatesOfHooks: number;
  unassigned: number;
  /** Imported per `target/surface`. */
  byTool: Record<string, number>;
  /** Imported per workspace id (`unassigned` for the rest). */
  byWorkspace: Record<string, number>;
  /** Folders of the unassigned sessions, with counts. */
  unassignedFolders: Record<string, number>;
  /** Earliest start and latest end of what was imported. */
  range: { from: string; to: string } | null;
  rows: ImportedRow[];
}

const READERS: Record<ImportSource, (context: ReaderContext) => Generator<ImportedSession>> = {
  cursor: readCursorIde,
  'cursor-cli': readCursorCli,
  kiro: readKiroCli,
  'kiro-ide': readKiroIde,
  claude: readClaudeCode,
  codex: readCodex,
  hermes: readHermes,
};

function emptySource(): SourceReport {
  return { found: 0, imported: 0, alreadyImported: 0, usageBackfilled: 0, subagents: 0, duplicatesOfHooks: 0, skipped: {}, errors: [] };
}

function bump(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

/** Parse `--since`: an ISO date or `30d`, `12h`. */
export function parseSince(text: string, now: number = Date.now()): number {
  const relative = /^(\d+)\s*([dhw])$/i.exec(text.trim());
  if (relative) {
    const unit = { h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 }[relative[2]!.toLowerCase() as 'h' | 'd' | 'w'];
    return now - Number(relative[1]) * unit;
  }
  const at = Date.parse(text);
  if (Number.isNaN(at)) throw new Error(`Cannot read --since "${text}". Use a date such as 2026-11-01 or a span such as 30d.`);
  return at;
}

/**
 * Import the chat history of the agents on this machine. Idempotent: a conversation is identified by the id its tool gives
 * it, so a second run finds the first one's rows and adds nothing. A conversation the hooks already recorded (same id, or
 * the same tool in the same workspace over the same time) is left to the hooks.
 */
export function runImport(options: ImportOptions): ImportReport {
  const { db } = options;
  const sqlite = db.$sqlite;
  const now = options.now ?? Date.now();
  const sources = options.sources ?? [...IMPORT_SOURCES];
  const report: ImportReport = {
    dryRun: Boolean(options.dryRun),
    sources: {},
    imported: 0,
    alreadyImported: 0,
    usageBackfilled: 0,
    subagents: 0,
    duplicatesOfHooks: 0,
    unassigned: 0,
    byTool: {},
    byWorkspace: {},
    unassignedFolders: {},
    range: null,
    rows: [],
  };
  const workspaces = (sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[]).map((row) => ({ id: row.id, path: row.path }));
  const byNative = sqlite.prepare('SELECT source FROM agent_sessions WHERE target_id = ? AND machine_id = ? AND native_id = ?');
  const unchecked = sqlite.prepare(
    "SELECT 1 AS hit FROM agent_sessions WHERE target_id = ? AND machine_id = ? AND native_id = ? AND source = 'import' AND usage_checked_at IS NULL"
  );
  const overlapping = sqlite.prepare(
    'SELECT 1 AS hit FROM agent_sessions WHERE source IS NULL AND target_id = ? AND workspace_id = ? AND started_at <= ? AND last_event_at >= ? LIMIT 1'
  );
  const temp = new TempArea();
  try {
    for (const source of sources) {
      const stats: ReaderStats = newStats();
      const mine = emptySource();
      report.sources[source] = mine;
      const context: ReaderContext = {
        paths: options.paths ?? defaultSourcePaths(),
        since: options.since,
        now,
        stats,
        temp,
        registered: (folder) => mapWorkspace(folder, workspaces) !== null,
        withThinking: Boolean(options.withThinking),
        needsUsage: (target, nativeId) => !options.dryRun && Boolean(unchecked.get(target, options.machineId, nativeId)),
        known: (target, nativeId) => {
          const row = byNative.get(target, options.machineId, nativeId) as { source: string | null } | undefined;
          if (!row) return false;
          if (row.source === 'import') mine.alreadyImported += 1;
          else mine.duplicatesOfHooks += 1;
          return true;
        },
      };
      for (const session of READERS[source](context)) {
        if (session.usageOnly) {
          if (applyImportedUsage({ db, accHome: options.accHome, machineId: options.machineId, workspaces, now }, session)) mine.usageBackfilled += 1;
          continue;
        }
        let mapped = null as ReturnType<typeof mapWorkspace>;
        for (const folder of session.paths) {
          mapped = mapWorkspace(folder, workspaces);
          if (mapped) break;
        }
        // A sub-agent run has its own id and is never what the hooks captured as the parent.
        if (
          mapped &&
          !session.subagentLabel &&
          overlapping.get(session.target, mapped.workspace.id, new Date(session.endedMs).toISOString(), new Date(session.startedMs).toISOString())
        ) {
          mine.duplicatesOfHooks += 1;
          continue;
        }
        const workspaceId = mapped?.workspace.id ?? UNASSIGNED_WORKSPACE;
        let id = '(dry run)';
        let turns = session.steps.filter((step) => step.kind === 'prompt').length;
        if (!options.dryRun) {
          try {
            const written = writeImportedSession(
              { db, accHome: options.accHome, machineId: options.machineId, memberId: options.memberId, workspaces, now },
              session
            );
            id = written.id;
            turns = written.turns;
          } catch (error) {
            mine.errors.push(`${session.nativeId}: ${error instanceof Error ? error.message : String(error)}`);
            continue;
          }
        }
        mine.imported += 1;
        if (session.subagentLabel) mine.subagents += 1;
        report.imported += 1;
        bump(report.byTool, `${session.target}/${session.surface}`);
        bump(report.byWorkspace, workspaceId);
        if (!mapped) {
          report.unassigned += 1;
          bump(report.unassignedFolders, session.paths[0] ?? '(no folder)');
        }
        const startedAt = new Date(session.startedMs).toISOString();
        const endedAt = new Date(session.endedMs).toISOString();
        report.range = {
          from: report.range && report.range.from < startedAt ? report.range.from : startedAt,
          to: report.range && report.range.to > endedAt ? report.range.to : endedAt,
        };
        report.rows.push({
          id,
          source,
          target: session.target,
          surface: session.surface,
          workspaceId,
          assigned: Boolean(mapped),
          originPath: session.paths[0] ?? null,
          startedAt,
          endedAt,
          turns,
        });
      }
      mine.found = stats.found;
      mine.skipped = stats.skipped;
      mine.errors.push(...stats.errors);
      report.alreadyImported += mine.alreadyImported;
      report.usageBackfilled += mine.usageBackfilled;
      report.subagents += mine.subagents;
      report.duplicatesOfHooks += mine.duplicatesOfHooks;
    }
  } finally {
    temp.close();
  }
  return report;
}

export function formatImportReport(report: ImportReport): string {
  const lines: string[] = [];
  lines.push(report.dryRun ? 'Dry run: nothing was written.' : 'Import done.');
  for (const [source, item] of Object.entries(report.sources) as [ImportSource, SourceReport][]) {
    const skipped = Object.entries(item.skipped)
      .map(([reason, count]) => `${count} ${reason}`)
      .join(', ');
    lines.push(
      `${source.padEnd(11)} ${item.found} found, ${item.imported} ${report.dryRun ? 'to import' : 'imported'}, ${item.alreadyImported} already imported, ${item.duplicatesOfHooks} already captured by hooks${item.subagents > 0 ? `, ${item.subagents} sub-agent runs` : ''}${item.usageBackfilled > 0 ? `, ${item.usageBackfilled} given token usage` : ''}${skipped ? `, skipped: ${skipped}` : ''}`
    );
    for (const error of item.errors.slice(0, 5)) lines.push(`  error: ${error}`);
    if (item.errors.length > 5) lines.push(`  ... ${item.errors.length - 5} more errors`);
  }
  lines.push(`total: ${report.imported} ${report.dryRun ? 'to import' : 'imported'}, ${report.unassigned} not in a registered workspace`);
  if (report.range) lines.push(`range: ${report.range.from.slice(0, 10)} to ${report.range.to.slice(0, 10)}`);
  return lines.join('\n');
}
