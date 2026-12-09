import { TRASH_DAYS } from '@acc/db';
import { flagValues, type ParsedArgs } from '../args.js';
import { applyMerge, formatOutcome, formatPlan, parseCategories, parseConflictKeys, readMergePlan } from './workspace-merge.js';
import { deleteWorkspace, deletedWorkspaces, readWorkspace, restoreDeletedWorkspace, setDisabled } from './workspace.js';

export const WORKSPACE_USAGE = `Usage:
  acc workspace disable <id>     stop syncing this repo; its files stay
  acc workspace enable <id>      sync it again
  acc workspace delete <id> --yes
                                 remove the files ACC wrote into the repo, take it out of the hooks and hide its
                                 sessions, memories and history for ${TRASH_DAYS} days, then delete them for good
  acc workspace undelete <id>    bring a deleted workspace back within ${TRASH_DAYS} days (then run acc sync <repo>)
  acc workspace deleted          list deleted workspaces
  acc workspace merge <from> <to> [--only memories,profile,handoffs,sessions,drift,history,switches,speckit]
                                 move the data of an old workspace (a repo that was moved or cloned again) into
                                 the new one. A database backup is made first.
      --dry-run                  print the plan and change nothing
      --json                     print the plan or the result as JSON
      --use-source <conflicts>   where both sides hold a setting, keep the old one (profile, content,
                                 memory-settings, handoff-settings, tools, switches, spec-flow); default: keep the target
      --keep-source              do not turn the old workspace off afterwards
      --remove-source --yes      delete the old workspace afterwards (30 days in the trash)
`;

export async function workspaceCommand(args: string[], options: { yes: boolean; flags?: ParsedArgs['flags'] }): Promise<string> {
  const [sub, id] = args;
  if (sub === 'merge') return mergeCommand(args.slice(1), options);
  if (sub === 'deleted') {
    const entries = deletedWorkspaces();
    if (entries.length === 0) return 'no deleted workspaces\n';
    return `${entries.map((entry) => `${entry.id}  ${entry.path}  deleted ${entry.deletedAt.slice(0, 10)}, gone for good after ${entry.purgeAfter.slice(0, 10)} (${entry.sessions} sessions, ${entry.memories} memories)`).join('\n')}\n`;
  }
  if (!id || !['disable', 'enable', 'delete', 'undelete'].includes(sub ?? '')) return WORKSPACE_USAGE;
  if (sub === 'undelete') {
    const entry = restoreDeletedWorkspace(id);
    return `undeleted ${entry.id} (${entry.sessions} sessions, ${entry.memories} memories). Run: acc sync ${entry.path}\n`;
  }
  const row = readWorkspace(id);
  if (!row) throw new Error(`Unknown workspace: ${id}. See acc workspace deleted for deleted ones.`);
  if (sub === 'disable' || sub === 'enable') {
    setDisabled(id, sub === 'disable');
    return sub === 'disable' ? `disabled ${id}: acc sync skips it, its files stay\n` : `enabled ${id}\n`;
  }
  if (!options.yes)
    return `This removes the files ACC wrote into ${row.path}, takes ${id} out of the hook files and hides its data for ${TRASH_DAYS} days.\nRun again with --yes to delete.\n`;
  const result = deleteWorkspace(id);
  const lines = [`deleted ${id}${result.repoFound ? '' : ' (repo folder not found, nothing on disk to clean)'}`];
  for (const file of result.files) lines.push(`  ${file.result} ${file.path}`);
  if (result.hooks > 0) lines.push(`  hooks: ${result.hooks} hook file entries updated`);
  lines.push(
    `  data hidden until ${result.trash.purgeAfter.slice(0, 10)} (${result.trash.sessions} sessions, ${result.trash.memories} memories). Undo: acc workspace undelete ${id}`
  );
  return `${lines.join('\n')}\n`;
}

function mergeCommand(args: string[], options: { yes: boolean; flags?: ParsedArgs['flags'] }): string {
  const flags = options.flags ?? {};
  const [from, to] = args;
  if (!from || !to) return WORKSPACE_USAGE;
  const parsed: ParsedArgs = { positional: args, flags };
  const only = flagValues(parsed, 'only');
  const categories = only.length > 0 ? parseCategories(only) : undefined;
  const useSource = parseConflictKeys(flagValues(parsed, 'use-source'));
  const json = flags.json === true;
  const removeSource = flags['remove-source'] === true;
  if (flags['dry-run'] === true) {
    const plan = readMergePlan(from, to);
    return json ? `${JSON.stringify({ dryRun: true, plan }, null, 2)}\n` : `${formatPlan(plan, categories)}dry run: nothing changed\n`;
  }
  if (removeSource && !options.yes) throw new Error(`--remove-source deletes ${from} (30 days in the trash). Add --yes to confirm.`);
  const outcome = applyMerge({ from, to, ...(categories ? { categories } : {}), useSource, disableSource: flags['keep-source'] !== true, removeSource });
  return json ? `${JSON.stringify({ dryRun: false, ...outcome }, null, 2)}\n` : formatOutcome(outcome);
}
