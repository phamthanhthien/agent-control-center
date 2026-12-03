import 'server-only';

/**
 * Turn the error of a failed session start into one plain sentence. A raw SQLite message ("UNIQUE constraint failed: ...")
 * means nothing to the person who clicked Start, so the known database failures are named instead.
 */
export function readableStartError(error: unknown, fallback = 'Could not start the session'): string {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/UNIQUE constraint failed/i.test(text)) return 'This agent session is already recorded. Reload the page, open it from the list, and try again.';
  if (/SQLITE_BUSY|database is locked/i.test(text)) return 'The ACC database is busy. Wait a moment and try again.';
  if (/SQLITE_|constraint failed|no such table|no such column/i.test(text))
    return 'ACC could not save the session to its database. Run `acc doctor` and try again.';
  return text.trim() || fallback;
}
