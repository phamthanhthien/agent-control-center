import { existsSync } from 'node:fs';
import path from 'node:path';
import { archiveSessions, closeDatabase, deleteSessions, descendantsOf, openDatabase, unarchiveSessions, type AccDatabase } from '@acc/db';
import { accHome } from '../commands/engine.js';

export const ARCHIVE_USAGE = [
  'Usage: acc sessions archive <id...>      hide Agents-page sessions from the Agents list (they stay on Sessions and Insights)',
  '       acc sessions unarchive <id...>',
  '       acc sessions delete <id...> [--with-children] --yes',
].join('\n');

/** An id as typed: the full id, or a prefix that only one ACP session has. */
function resolveIds(db: AccDatabase, typed: string[]): string[] {
  return typed.map((value) => {
    const rows = db.$sqlite
      .prepare("SELECT id FROM agent_sessions WHERE source = 'acp' AND id LIKE ? ESCAPE '\\' LIMIT 2")
      .all(`${value.replace(/[\\%_]/g, '\\$&')}%`) as {
      id: string;
    }[];
    const exact = rows.find((row) => row.id === value);
    if (exact) return exact.id;
    if (rows.length === 0) throw new Error(`No Agents-page session starts with "${value}".`);
    if (rows.length > 1) throw new Error(`More than one session starts with "${value}". Type more of the id.`);
    return rows[0]!.id;
  });
}

const REASON = {
  live: 'it is still running: stop it first',
  worktree: 'its worktree is still active or kept: merge or discard it first',
  unknown: 'it is not an Agents-page session',
} as const;

/** `acc sessions archive|unarchive|delete <id...>`. Returns the text to print. */
export function sessionsArchiveCommand(action: 'archive' | 'unarchive' | 'delete', args: string[]): string {
  const ids = args.filter((arg) => !arg.startsWith('--'));
  if (ids.length === 0) throw new Error(ARCHIVE_USAGE);
  if (action === 'delete' && !args.includes('--yes'))
    throw new Error('Deleting removes the session, its events and its stored content. Re-run with --yes to confirm.');
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) throw new Error('There is no database yet. Run `acc init` first.');
  const db = openDatabase(file);
  try {
    const resolved = resolveIds(db, ids);
    if (action === 'archive') return `archived ${archiveSessions(db, resolved)} of ${resolved.length} sessions`;
    if (action === 'unarchive') return `restored ${unarchiveSessions(db, resolved)} of ${resolved.length} sessions`;
    const withChildren = args.includes('--with-children');
    const kids = descendantsOf(db, resolved);
    const result = deleteSessions(db, accHome(), resolved, { withChildren });
    const lines = [`deleted ${result.deleted.length} sessions`];
    if (kids.length > 0 && !withChildren)
      lines.push(`${kids.length} child sessions were kept and are now top-level sessions (use --with-children to delete them too)`);
    for (const item of result.refused) lines.push(`kept ${item.id}: ${REASON[item.reason]}`);
    return lines.join('\n');
  } finally {
    closeDatabase(db);
  }
}
