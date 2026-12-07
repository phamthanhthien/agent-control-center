import { existsSync } from 'node:fs';
import path from 'node:path';
import { backfillSessionFiles, closeDatabase, formatBackfill, openDatabase, parseSince } from '@acc/db';
import { flagValues, parseArgs } from '../args.js';
import { accHome } from '../commands/engine.js';

export const BACKFILL_USAGE = 'Usage: acc sessions backfill-files [--session <id>] [--since <date|30d>] [--dry-run]';

/** `acc sessions backfill-files`: fill "Files touched" of sessions recorded before it was complete (events, then git). */
export function sessionsBackfillCommand(args: string[]): string {
  const parsed = parseArgs(args, ['session', 'since']);
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) throw new Error('No ACC database yet. Run `acc init`.');
  const sinceText = flagValues(parsed, 'since')[0];
  const db = openDatabase(file);
  try {
    return formatBackfill(
      backfillSessionFiles(db, {
        sessionId: flagValues(parsed, 'session')[0],
        since: sinceText ? new Date(parseSince(sinceText)).toISOString() : undefined,
        dryRun: parsed.flags['dry-run'] === true,
      })
    );
  } finally {
    closeDatabase(db);
  }
}
