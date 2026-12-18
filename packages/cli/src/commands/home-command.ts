import { flagValues, parseArgs } from '../args.js';
import { addHome, formatHomePreview, listHomes, previewHomeAdd, removeHome } from './home.js';
import { machineHomes } from '@acc/core';
import { askYesNo } from './toolsCommand.js';
import { attachHome, detachHome, formatHomeOverview, formatHomeStatus, homeOverview, homeStatus, initHome, resetHome } from './home-workspace.js';

export const HOME_USAGE = `Usage:
  acc home add <path> [--yes]    register a local home repo (a folder with acc.home.yaml). Shows what it holds and
                                 asks first. The folder is read as it is on disk, including edits not yet committed.
  acc home list [--json]         the homes on this machine, what each holds and whether its folder is still there
  acc home remove <id>           forget a home. The folder is never deleted.
  acc home status [<workspace>] [--all] [--json]
                                 the home manifest a workspace matched (default: the repo you are in), and where this
                                 machine differs from it. --all: one line per registered workspace
  acc home attach <workspace> <home> [--manifest <id>]
                                 use this home for the workspace even if another one matches. Stays until detach
  acc home detach <workspace>    forget the recorded match (a repo that still matches is recorded again by acc sync)
  acc home reset <workspace>     write the manifest's profile, tools and switches into this machine again
  acc home init <dir> [--id <id>]
                                 write a starter home: acc.home.yaml and one manifest per registered workspace
`;

export async function homeCommand(args: string[], options: { yes: boolean }): Promise<string> {
  const parsed = parseArgs(args, ['ref', 'manifest', 'id']);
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
  if (sub === 'status') {
    if (parsed.flags.all === true) {
      const rows = await homeOverview();
      return parsed.flags.json === true ? `${JSON.stringify(rows, null, 2)}\n` : formatHomeOverview(rows);
    }
    const status = await homeStatus(target);
    return parsed.flags.json === true ? `${JSON.stringify(status, null, 2)}\n` : formatHomeStatus(status);
  }
  if (sub === 'attach') {
    const home = parsed.positional[2];
    if (!target || !home) return HOME_USAGE;
    return attachHome(target, home, flagValues(parsed, 'manifest')[0]);
  }
  if (sub === 'detach') return target ? detachHome(target) : HOME_USAGE;
  if (sub === 'reset') return target ? resetHome(target) : HOME_USAGE;
  if (sub === 'init') return target ? initHome(target, { ...(flagValues(parsed, 'id')[0] ? { id: flagValues(parsed, 'id')[0] as string } : {}) }) : HOME_USAGE;
  return HOME_USAGE;
}
