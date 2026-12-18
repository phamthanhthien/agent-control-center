import { flagValues, parseArgs } from '../args.js';
import { addHome, formatHomePreview, listHomes, previewHomeAdd, removeHome } from './home.js';
import { machineHomes } from '@acc/core';
import { askYesNo } from './toolsCommand.js';

export const HOME_USAGE = `Usage:
  acc home add <path> [--yes]    register a local home repo (a folder with acc.home.yaml). Shows what it holds and
                                 asks first. The folder is read as it is on disk, including edits not yet committed.
  acc home list [--json]         the homes on this machine, what each holds and whether its folder is still there
  acc home remove <id>           forget a home. The folder is never deleted.
`;

export async function homeCommand(args: string[], options: { yes: boolean }): Promise<string> {
  const parsed = parseArgs(args, ['ref']);
  const [sub, target] = parsed.positional;
  if (sub === 'add') {
    if (!target) return HOME_USAGE;
    if (flagValues(parsed, 'ref').length > 0) throw new Error('--ref applies to a git remote, which acc home add does not clone yet.');
    const preview = previewHomeAdd(target, machineHomes());
    const text = formatHomePreview(preview);
    if (!options.yes && !(await askYesNo(`${text}Add this home?`))) return `${text}Not added${process.stdin.isTTY ? '' : ' (pass --yes to add)'}.\n`;
    addHome(preview.entry);
    return `${text}added ${preview.entry.id}\n`;
  }
  if (sub === 'list') {
    const rows = listHomes();
    if (parsed.flags.json === true) return `${JSON.stringify(rows, null, 2)}\n`;
    if (rows.length === 0) return 'no homes. Add one with acc home add <path>\n';
    return `${rows
      .map((row) => {
        const c = row.counts;
        const detail = `${c.rules} rules, ${c.skills} skills, ${c.prompts} prompts, ${c.agents} role presets`;
        const state = row.status === 'ok' ? detail : `${row.status}${row.message ? `: ${row.message}` : ''}`;
        return `${row.id}${row.title ? `  ${row.title}` : ''}\n  ${row.dir}\n  ${state}`;
      })
      .join('\n')}\n`;
  }
  if (sub === 'remove') {
    if (!target) return HOME_USAGE;
    if (parsed.flags.delete === true) throw new Error('acc home remove never deletes a local folder. Delete it yourself if you want it gone.');
    const removed = removeHome(target);
    return `removed ${removed.id}. The folder ${removed.dir} was left as it is.\n`;
  }
  return HOME_USAGE;
}
