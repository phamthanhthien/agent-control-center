import { existsSync } from 'node:fs';
import path from 'node:path';
import { backfillSessionFiles, closeDatabase, formatBackfill, openDatabase, parseSince } from '@acc/db';
import { flagValues, parseArgs } from '../args.js';
import { accHome } from '../commands/engine.js';

export const BACKFILL_USAGE = 'Usage: acc sessions backfill-files [--session <id>] [--since <date|30d>] [--dry-run]';

/** Bad arguments: the only error that is followed by the usage line. */
export class BackfillUsageError extends Error {}

/** `acc sessions backfill-files`: fill "Files touched" of sessions recorded before it was complete (events, then git). */
export function sessionsBackfillCommand(args: string[]): string {
  const parsed = parseArgs(args, ['session', 'since']);
  const known = new Set(['session', 'since', 'dry-run']);
  const unknown = Object.keys(parsed.flags).find((name) => !known.has(name));
  if (unknown) throw new BackfillUsageError(`Unknown option --${unknown}`);
  if (parsed.positional.length) throw new BackfillUsageError(`Unexpected argument ${parsed.positional[0]}`);
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) throw new Error('No ACC database yet. Run `acc init`.');
  const sinceText = flagValues(parsed, 'since')[0];
  let since: string | undefined;
  if (sinceText) {
    try {
      since = new Date(parseSince(sinceText)).toISOString();
    } catch (error) {
      throw new BackfillUsageError(error instanceof Error ? error.message : `Invalid --since value: ${sinceText}`);
    }
  }
  const db = openDatabase(file);
  try {
    return formatBackfill(
      backfillSessionFiles(db, {
        sessionId: flagValues(parsed, 'session')[0],
        since,
        dryRun: parsed.flags['dry-run'] === true,
        onProgress: (done, total) => process.stderr.write(`backfill-files: ${done}/${total} sessions\n`),
      })
    );
  } finally {
    closeDatabase(db);
  }
}

/** What goes to stderr when the command fails: the real error, plus the usage line for bad arguments only. */
export function backfillFailureText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `${message}\n${error instanceof BackfillUsageError ? `${BACKFILL_USAGE}\n` : ''}`;
}
