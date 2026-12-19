import { flagValues, parseArgs } from '../args.js';
import { rmSync } from 'node:fs';
import { addHome, deleteClone, formatHomePreview, isManagedClone, listHomes, looksLikeRemote, previewHomeAdd, removeHome, updateHomeEntry } from './home.js';
import { applyPull, cloneHome, formatPullPreview, previewPull } from './home-clone.js';
import { readMachine } from './engine.js';
import { machineHomes } from '@acc/core';
import { askYesNo } from './toolsCommand.js';
import { importAfter, importCommand, proposeCommand } from './home-memory.js';
import { attachHome, detachHome, formatHomeOverview, formatHomeStatus, homeOverview, homeStatus, initHome, resetHome } from './home-workspace.js';

export const HOME_USAGE = `Usage:
  acc home add <path|git-url> [--ref <branch|tag>] [--yes]
                                 register a home repo (a folder with acc.home.yaml). A local folder is read as it is
                                 on disk, including edits not yet committed. A git URL is cloned (depth 1) into
                                 <ACC_HOME>/home/<id>/. Shows what it holds and asks first
  acc home list [--json]         the homes on this machine, what each holds and whether its folder is still there
  acc home pull [<id>] [--yes]   fetch a cloned home, show the new commits and changed files, fast-forward after you
                                 say yes. A clone with local edits or a rewritten history is left alone
  acc home remove <id> [--delete] [--yes]
                                 forget a home. A local folder is never deleted; --delete also deletes a clone that
                                 acc home add made
  acc home status [<workspace>] [--all] [--json]
                                 the home manifest a workspace matched (default: the repo you are in), and where this
                                 machine differs from it. --all: one line per registered workspace
  acc home attach <workspace> <home> [--manifest <id>]
                                 use this home for the workspace even if another one matches. Stays until detach
  acc home detach <workspace>    forget the recorded match (a repo that still matches is recorded again by acc sync)
  acc home reset <workspace>     write the manifest's profile, tools and switches into this machine again
  acc home init <dir> [--id <id>]
                                 write a starter home: acc.home.yaml and one manifest per registered workspace
  acc home memory propose [<id>] [--workspace <ws>] [--global]
                                 write the active memories of the repos that match a manifest of the home, and are not yet
                                 in it, into memory/<manifest id>.jsonl of the checkout. --global adds the global ones to
                                 memory/global.jsonl. Needs memory.publish: confirmed in acc.home.yaml. Commits nothing
  acc home memory import [<id>]  read the memory files of a home again: add new lines, forget memories whose line is gone
`;

async function addRemote(url: string, ref: string | undefined, yes: boolean): Promise<string> {
  if (!readMachine()) throw new Error('Run `acc init` first.');
  const pending = cloneHome(url, ref, machineHomes());
  try {
    const text = formatHomePreview(pending.preview);
    if (!yes && !(await askYesNo(`${text}Add this home?`))) return `${text}Not added${process.stdin.isTTY ? '' : ' (pass --yes to add)'}.\n`;
    const entry = pending.keep();
    try {
      addHome(entry);
    } catch (error) {
      rmSync(entry.dir, { recursive: true, force: true });
      throw error;
    }
    return `${text}added ${entry.id}\n${await importAfter(entry)}`;
  } finally {
    pending.discard();
  }
}

async function removeCommand(id: string, parsed: ReturnType<typeof parseArgs>, yes: boolean): Promise<string> {
  if (parsed.flags.delete !== true) {
    const removed = removeHome(id);
    return `removed ${removed.id}. ${removed.url ? `The clone ${removed.dir} was left on disk: acc home remove ${removed.id} --delete deletes it` : `The folder ${removed.dir} was left as it is`}.\n`;
  }
  const entry = machineHomes().find((item) => item.id === id);
  if (!entry) throw new Error(`Unknown home: ${id}. See acc home list.`);
  if (!entry.url) throw new Error('acc home remove never deletes a local folder. Delete it yourself if you want it gone.');
  if (!isManagedClone(entry))
    throw new Error(`${entry.dir} is not a clone made by acc home add, so --delete will not touch it. Delete it yourself if you want it gone.`);
  const question = `Forget ${entry.id} and delete the clone ${entry.dir}?`;
  if (!yes && !(await askYesNo(question))) return `${question}\nNot removed${process.stdin.isTTY ? '' : ' (pass --yes to confirm)'}.\n`;
  const removed = removeHome(id);
  deleteClone(removed);
  return `removed ${removed.id} and deleted ${removed.dir}\n`;
}

async function pullCommand(id: string | undefined, yes: boolean): Promise<string> {
  const homes = machineHomes();
  if (id && !homes.some((item) => item.id === id)) throw new Error(`Unknown home: ${id}. See acc home list.`);
  const picked = id ? homes.filter((item) => item.id === id) : homes.filter((item) => item.url);
  if (!id && picked.length === 0)
    return homes.length === 0 ? 'no homes. Add one with acc home add <path|git-url>\n' : 'no cloned homes to pull. A local folder is read as it is on disk.\n';
  const out: string[] = [];
  for (const entry of picked) {
    let preview;
    try {
      preview = previewPull(entry);
    } catch (error) {
      if (id) throw error;
      out.push(`${entry.id}: not pulled: ${(error as Error).message}\n`);
      continue;
    }
    const text = formatPullPreview(preview);
    if (preview.state === 'current') {
      // A checkout moved by hand (or a machine.yaml from before sha tracking) is brought in line with what is on disk.
      if (entry.sha !== preview.from) updateHomeEntry(entry.id, { sha: preview.from });
      out.push(text);
    } else if (preview.state === 'blocked') out.push(text);
    else if (!yes && !(await askYesNo(`${text}Apply this pull?`))) out.push(`${text}Not applied${process.stdin.isTTY ? '' : ' (pass --yes to apply)'}.\n`);
    else {
      const applied = applyPull(entry);
      const warnings = applied.issues.map((issue) => `  warning: ${issue.file}: ${issue.message}\n`).join('');
      out.push(`${text}pulled ${entry.id} to ${applied.sha.slice(0, 7)}\n${warnings}${await importAfter({ ...entry, sha: applied.sha })}`);
    }
  }
  return out.join('');
}

export async function homeCommand(args: string[], options: { yes: boolean }): Promise<string> {
  const parsed = parseArgs(args, ['ref', 'manifest', 'id', 'workspace']);
  const [sub, target] = parsed.positional;
  if (sub === 'add') {
    if (!target) return HOME_USAGE;
    const ref = flagValues(parsed, 'ref')[0];
    if (looksLikeRemote(target)) return addRemote(target, ref, options.yes);
    if (ref) throw new Error('--ref applies to a git remote. A local folder is read as it is on disk.');
    const preview = previewHomeAdd(target, machineHomes());
    const text = formatHomePreview(preview);
    if (!options.yes && !(await askYesNo(`${text}Add this home?`))) return `${text}Not added${process.stdin.isTTY ? '' : ' (pass --yes to add)'}.\n`;
    addHome(preview.entry);
    return `${text}added ${preview.entry.id}\n${await importAfter(preview.entry)}`;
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
        const remote = row.url ? `\n  ${row.url}${row.ref ? ` @ ${row.ref}` : ''}${row.sha ? ` (${row.sha.slice(0, 7)})` : ''}` : '';
        return `${row.id}${row.title ? `  ${row.title}` : ''}\n  ${row.dir}${remote}\n  ${state}`;
      })
      .join('\n')}\n`;
  }
  if (sub === 'remove') {
    if (!target) return HOME_USAGE;
    return removeCommand(target, parsed, options.yes);
  }
  if (sub === 'pull') return pullCommand(target, options.yes);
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
  if (sub === 'memory') {
    const id = parsed.positional[2];
    if (target === 'propose')
      return proposeCommand(id, {
        ...(flagValues(parsed, 'workspace')[0] ? { workspace: flagValues(parsed, 'workspace')[0] as string } : {}),
        global: parsed.flags.global === true,
      });
    if (target === 'import') return importCommand(id);
    return HOME_USAGE;
  }
  if (sub === 'init') return target ? initHome(target, { ...(flagValues(parsed, 'id')[0] ? { id: flagValues(parsed, 'id')[0] as string } : {}) }) : HOME_USAGE;
  return HOME_USAGE;
}
