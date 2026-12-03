import { spawn } from 'node:child_process';
import { existsSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  backfill,
  extractRunning,
  extractSession,
  hasAutoReviewWork,
  reviewRunning,
  listOpenConflicts,
  llmUsage,
  makeContext,
  maintainIfDue,
  openDatabase,
  pendingSessions,
  refreshMemoryInject,
  runMaintenance,
  runPending,
  stampMaintenance,
  withExtractLock,
  type AccDatabase,
  type BackfillResult,
  type Provider,
  type SessionRun,
} from '@acc/db';
import { flagValues, type ParsedArgs } from '../args.js';
import { accHome } from '../commands/engine.js';
import { kickMemoryEmbedding } from './memoryVectors.js';
import { accBinPath } from '../accBin.js';

/*
 * Extraction from sessions (docs/spec-memory.md §4.2). `tick` and `ingest` start a detached `acc memory extract --auto` when a
 * session is due; hooks never wait for it. One process runs at a time (a lock file), and the rule tier needs no network.
 */

function entry(): string {
  return accBinPath();
}

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

/** Start `acc memory extract --auto` in the background when a session is due and no extraction is running. Never throws. */
export function kickMemoryExtraction(db: AccDatabase, now: number = Date.now()): boolean {
  try {
    if (process.env.VITEST || process.env.ACC_NO_MEMORY_EXTRACT) return false;
    const home = accHome();
    if (extractRunning(home, now)) return false;
    if (pendingSessions(db, { now }).length === 0) return false;
    const child = spawn(process.execPath, [entry(), 'memory', 'extract', '--auto'], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ACC_HOME: home },
      windowsHide: true,
    });
    child.on('error', () => undefined);
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** A started pass is not repeated sooner than this, so a tool that is not logged in is not tried at every tick. */
const REVIEW_RETRY_MS = 10 * 60_000;
const REVIEW_STAMP = 'memory-review.last';

/**
 * Start `acc memory review --auto` in the background when a repo asks for automatic review, work is waiting, the review limit
 * of its tool has room and no pass is running. At most one process; hooks never wait for it. Never throws.
 */
export function kickMemoryReview(db: AccDatabase, now: number = Date.now()): boolean {
  try {
    if (process.env.VITEST || process.env.ACC_NO_MEMORY_EXTRACT) return false;
    const home = accHome();
    if (reviewRunning(home, now)) return false;
    const stamp = path.join(home, REVIEW_STAMP);
    try {
      if (now - statSync(stamp).mtimeMs < REVIEW_RETRY_MS) return false;
    } catch {
      // No stamp yet.
    }
    if (!hasAutoReviewWork(db, now)) return false;
    writeFileSync(stamp, `${new Date(now).toISOString()}\n`);
    utimesSync(stamp, new Date(now), new Date(now));
    const child = spawn(process.execPath, [entry(), 'memory', 'review', '--auto'], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ACC_HOME: home },
      windowsHide: true,
    });
    child.on('error', () => undefined);
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** The daily pass (fading, 14-day pending archive, stale paths, purge) when it is due. Called from `tick`. Never throws. */
export function memoryHousekeeping(): void {
  try {
    if (!existsSync(dbFile())) return;
    const db = openDatabase(dbFile());
    try {
      maintainIfDue(db, accHome());
      refreshMemoryInject(db, accHome());
      kickMemoryEmbedding(db);
      kickMemoryReview(db);
    } finally {
      db.$sqlite.close();
    }
  } catch {
    // Housekeeping is best effort.
  }
}

function capsOf(raw: string | undefined): Partial<Record<Provider, number>> {
  const caps: Partial<Record<Provider, number>> = {};
  for (const part of (raw ?? '').split(',').filter(Boolean)) {
    const [name, count] = part.split(/[=:]/);
    if ((name === 'kiro' || name === 'cursor') && Number.isFinite(Number(count))) caps[name] = Math.max(0, Number(count));
  }
  return caps;
}

function describeRun(run: SessionRun): string {
  if (run.skipped) return `  ${run.sessionId.slice(0, 12)}  skipped: ${run.skipped}`;
  const rule = run.rule ? `rules +${run.rule.created}${run.rule.merged ? ` (=${run.rule.merged})` : ''}` : 'rules -';
  const llm = run.llm
    ? `llm ${run.llm.status}${run.llm.status === 'ok' ? ` +${run.llm.created}${run.llm.merged ? ` (=${run.llm.merged})` : ''}` : ''}${run.llm.error ? ` (${run.llm.error.slice(0, 60)})` : ''}`
    : 'llm -';
  return `  ${run.sessionId.slice(0, 12)}  ${run.workspaceId}  ${rule}, ${llm}`;
}

export function formatBackfill(result: BackfillResult): string {
  return [
    `${result.sessions} sessions read, ${result.skipped} skipped`,
    `rule tier: ${result.rule.created} memories created, ${result.rule.merged} already known`,
    `LLM tier: ${result.llm.calls} calls, ${result.llm.created} memories created, ${result.llm.merged} already known, ${result.llm.errors} errors, ${result.llm.limited} sessions left for the next day or the cap`,
  ].join('\n');
}

function one(parsed: ParsedArgs, name: string): string | undefined {
  return flagValues(parsed, name)[0];
}

/** `acc memory extract|maintain|runs`. */
export async function extractCommand(parsed: ParsedArgs, sub: string): Promise<string> {
  const json = parsed.flags.json === true;
  const home = accHome();
  if (!existsSync(dbFile())) throw new Error('No ACC database yet. Run `acc init`.');
  const db = openDatabase(dbFile());
  try {
    if (sub === 'maintain') {
      const result = runMaintenance(db);
      stampMaintenance(home);
      return json
        ? JSON.stringify(result, null, 2)
        : `faded ${result.faded}, archived ${result.archivedWeak} faded and ${result.archivedPending} unconfirmed, marked ${result.markedStale} stale, purged ${result.purged.memories} forgotten memories and ${result.purged.recalls} old recall rows`;
    }
    if (sub === 'runs') {
      const limit = Number(one(parsed, 'limit')) || 20;
      const rows = db.$sqlite
        .prepare(
          'SELECT id, session_id, method, status, tool, items, input_bytes, duration_ms, error, trigger, created_at FROM memory_extract_runs ORDER BY id DESC LIMIT ?'
        )
        .all(limit) as Record<string, unknown>[];
      if (json) return JSON.stringify(rows, null, 2);
      const usage = llmUsage(db)
        .map((item) => `${item.provider} ${item.used}/${item.limit} today`)
        .join(', ');
      const open = listOpenConflicts(db).length;
      return [
        `${usage}; ${open} pair${open === 1 ? '' : 's'} waiting for review`,
        ...rows.map(
          (row) =>
            `${String(row.created_at).slice(0, 16).replace('T', ' ')}  ${String(row.method).padEnd(5)} ${String(row.status).padEnd(11)} ${String(row.tool ?? '-').padEnd(6)} ${String(row.items ?? '-').padStart(2)} items  ${String(row.session_id).slice(0, 12)}${row.error ? `  ${String(row.error).slice(0, 70)}` : ''}`
        ),
      ].join('\n');
    }

    // sub === 'extract'
    const llm = parsed.flags['no-llm'] === true ? 'off' : 'auto';
    const caps = capsOf(flagValues(parsed, 'llm-cap').join(','));
    const auto = parsed.flags.auto === true;
    const days = Number(one(parsed, 'days')) || 30;
    const outcome = withExtractLock(home, () => {
      if (parsed.flags.backfill === true) return { kind: 'backfill' as const, result: backfill(db, { accHome: home, days, llm, llmCaps: caps }) };
      const session = one(parsed, 'session');
      if (session) {
        const ctx = makeContext({ accHome: home, llm, llmCaps: caps, trigger: 'manual' });
        return { kind: 'runs' as const, runs: [extractSession(db, session, ctx)] };
      }
      const batch = runPending(db, { accHome: home, llm, llmCaps: caps });
      return { kind: 'runs' as const, runs: batch.runs };
    });
    if (!outcome) return auto ? '' : 'another extraction is already running';
    // New memories get their vector in the background.
    kickMemoryEmbedding(db);
    if (auto) return '';
    if (outcome.kind === 'backfill') return json ? JSON.stringify(outcome.result, null, 2) : formatBackfill(outcome.result);
    if (json) return JSON.stringify(outcome.runs, null, 2);
    return outcome.runs.length ? outcome.runs.map(describeRun).join('\n') : 'nothing to extract: no session is due';
  } finally {
    db.$sqlite.close();
  }
}
