import { TRASH_DAYS } from '@acc/db';
import type { KeepItem, ProjectOnlySetting } from '@acc/core';
import { flagValues, parseArgs, type ParsedArgs } from '../args.js';
import { applyProjectOnly, parseKeepTokens, previewProjectOnly, readWorkspaceProjectOnly } from '../project-only/service.js';
import { askYesNo } from './toolsCommand.js';
import { applyMergeVia, formatOutcome, formatPlan, parseCategories, parseConflictKeys, readMergePlanVia } from './workspace-merge.js';
import { deleteWorkspaceVia, deletedWorkspaces, readWorkspaceVia, restoreDeletedWorkspaceVia, setDisabledVia } from './workspace.js';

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

function describeSetting(id: string, setting: ProjectOnlySetting): string {
  const keep = setting.keep.map((item) => `${item.kind}:${item.id}`).join(', ');
  return `${id}: project-only ${setting.on ? 'on' : 'off'}${keep ? `, keeps ${keep}` : ''}\n`;
}

/** `acc workspace set <id> --project-only on|off [--keep ...]`: preview, ask, store, sync. */
async function setCommand(raw: string[], yes: boolean): Promise<string> {
  const parsed = parseArgs(raw, ['project-only', 'keep']);
  const id = parsed.positional[1];
  if (!id) return WORKSPACE_USAGE;
  if (!(await readWorkspaceVia(id))) throw new Error(`Unknown workspace: ${id}. Register it first with acc sync <repo>.`);
  const current = readWorkspaceProjectOnly(id);
  const modeFlag = parsed.flags['project-only'];
  const mode = Array.isArray(modeFlag) ? modeFlag[0] : undefined;
  if (mode !== undefined && mode !== 'on' && mode !== 'off') throw new Error('--project-only takes on or off');
  const keepGiven = parsed.flags.keep !== undefined;
  if (modeFlag === undefined && !keepGiven) return describeSetting(id, current);
  const keep: KeepItem[] = keepGiven ? parseKeepTokens(id, flagValues(parsed, 'keep')) : current.keep;
  const next: ProjectOnlySetting = { on: mode === undefined ? current.on : mode === 'on', keep };
  const preview = await previewProjectOnly(id, next);
  const lines = [
    `project-only ${next.on ? 'on' : 'off'} for ${id}${next.keep.length ? `, keeping ${next.keep.map((item) => `${item.kind}:${item.id}`).join(', ')}` : ''}:`,
  ];
  for (const agent of preview.agents)
    lines.push(`  ${agent.agentId}: ${agent.before.toLocaleString('en-US')} -> ${agent.after.toLocaleString('en-US')} tokens`);
  for (const file of preview.files) lines.push(`  ${file.change} ${file.path}${file.targetId === 'acc' ? '' : `  (${file.targetId})`}`);
  if (preview.files.length === 0) lines.push('  no file changes');
  const ok = yes || (await askYesNo('Apply this and sync the workspace?'));
  if (!ok) return `${lines.join('\n')}\nNot applied${process.stdin.isTTY ? '' : ' (pass --yes to apply)'}.\n`;
  const applied = await applyProjectOnly(id, next);
  return `${lines.join('\n')}\n${applied.message}\n`;
}

export async function workspaceCommand(args: string[], options: { yes: boolean; raw?: string[]; flags?: ParsedArgs['flags'] }): Promise<string> {
  const [sub, id] = args;
  if (sub === 'merge') return mergeCommand(args.slice(1), options);
  if (sub === 'set') return setCommand(options.raw ?? args, options.yes);
  if (sub === 'deleted') {
    const entries = deletedWorkspaces();
    if (entries.length === 0) return 'no deleted workspaces\n';
    return `${entries.map((entry) => `${entry.id}  ${entry.path}  deleted ${entry.deletedAt.slice(0, 10)}, gone for good after ${entry.purgeAfter.slice(0, 10)} (${entry.sessions} sessions, ${entry.memories} memories)`).join('\n')}\n`;
  }
  if (!id || !['disable', 'enable', 'delete', 'undelete'].includes(sub ?? '')) return WORKSPACE_USAGE;
  if (sub === 'undelete') {
    const entry = await restoreDeletedWorkspaceVia(id);
    return `undeleted ${entry.id} (${entry.sessions} sessions, ${entry.memories} memories). Run: acc sync ${entry.path}\n`;
  }
  const row = await readWorkspaceVia(id);
  if (!row) throw new Error(`Unknown workspace: ${id}. See acc workspace deleted for deleted ones.`);
  if (sub === 'disable' || sub === 'enable') {
    await setDisabledVia(id, sub === 'disable');
    return sub === 'disable' ? `disabled ${id}: acc sync skips it, its files stay\n` : `enabled ${id}\n`;
  }
  if (!options.yes)
    return `This removes the files ACC wrote into ${row.path}, takes ${id} out of the hook files and hides its data for ${TRASH_DAYS} days.\nRun again with --yes to delete.\n`;
  const result = await deleteWorkspaceVia(id);
  const lines = [`deleted ${id}${result.repoFound ? '' : ' (repo folder not found, nothing on disk to clean)'}`];
  for (const file of result.files) lines.push(`  ${file.result} ${file.path}`);
  if (result.hooks > 0) lines.push(`  hooks: ${result.hooks} hook file entries updated`);
  lines.push(
    `  data hidden until ${result.trash.purgeAfter.slice(0, 10)} (${result.trash.sessions} sessions, ${result.trash.memories} memories). Undo: acc workspace undelete ${id}`
  );
  return `${lines.join('\n')}\n`;
}

async function mergeCommand(args: string[], options: { yes: boolean; flags?: ParsedArgs['flags'] }): Promise<string> {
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
    const plan = await readMergePlanVia(from, to);
    return json ? `${JSON.stringify({ dryRun: true, plan }, null, 2)}\n` : `${formatPlan(plan, categories)}dry run: nothing changed\n`;
  }
  if (removeSource && !options.yes) throw new Error(`--remove-source deletes ${from} (30 days in the trash). Add --yes to confirm.`);
  const outcome = await applyMergeVia({
    from,
    to,
    ...(categories ? { categories } : {}),
    useSource,
    disableSource: flags['keep-source'] !== true,
    removeSource,
  });
  return json ? `${JSON.stringify({ dryRun: false, ...outcome }, null, 2)}\n` : formatOutcome(outcome);
}
