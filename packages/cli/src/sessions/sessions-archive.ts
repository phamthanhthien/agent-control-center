import { existsSync } from 'node:fs';
import path from 'node:path';
import { cliDb } from '../commands/cli-db.js';
import { accHome } from '../commands/engine.js';

export const ARCHIVE_USAGE = [
  'Usage: acc sessions archive <id...>      hide Agents-page sessions from the Agents list (they stay on Sessions and Insights)',
  '       acc sessions unarchive <id...>',
  '       acc sessions delete <id...> [--with-children] --yes',
].join('\n');

/** `acc sessions archive|unarchive|delete <id...>`. Returns the text to print. */
export async function sessionsArchiveCommand(action: 'archive' | 'unarchive' | 'delete', args: string[]): Promise<string> {
  const ids = args.filter((arg) => !arg.startsWith('--'));
  if (ids.length === 0) throw new Error(ARCHIVE_USAGE);
  if (action === 'delete' && !args.includes('--yes'))
    throw new Error('Deleting removes the session, its events and its stored content. Re-run with --yes to confirm.');
  const home = accHome();
  if (!existsSync(path.join(home, 'acc.db'))) throw new Error('There is no database yet. Run `acc init` first.');
  return cliDb(home, 'sessionsArchive', { action, ids, withChildren: args.includes('--with-children') });
}
