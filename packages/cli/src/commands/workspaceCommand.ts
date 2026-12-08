import { TRASH_DAYS } from '@acc/db';
import type { KeepItem, ProjectOnlySetting } from '@acc/core';
import { flagValues, parseArgs } from '../args.js';
import { applyProjectOnly, parseKeepTokens, previewProjectOnly, readWorkspaceProjectOnly } from '../project-only/service.js';
import { askYesNo } from './toolsCommand.js';
import { deleteWorkspace, deletedWorkspaces, readWorkspace, restoreDeletedWorkspace, setDisabled } from './workspace.js';

export const WORKSPACE_USAGE = `Usage:
  acc workspace disable <id>     stop syncing this repo; its files stay
  acc workspace enable <id>      sync it again
  acc workspace delete <id> --yes
                                 remove the files ACC wrote into the repo, take it out of the hooks and hide its
                                 sessions, memories and history for ${TRASH_DAYS} days, then delete them for good
  acc workspace undelete <id>    bring a deleted workspace back within ${TRASH_DAYS} days (then run acc sync <repo>)
  acc workspace deleted          list deleted workspaces
  acc workspace set <id> [--project-only on|off] [--keep <item,...>] [--yes]
                                 project-only mode: agents in this repo get only its own rules, skills and memory.
                                 --keep names global items to keep: rule:<id>, skill:<id>, prompt:<id>, memory:<id>, or a
                                 bare name. Shows what changes in the files, asks, then syncs. Without flags it shows the setting.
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
  if (!readWorkspace(id)) throw new Error(`Unknown workspace: ${id}. Register it first with acc sync <repo>.`);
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

export async function workspaceCommand(args: string[], options: { yes: boolean; raw?: string[] }): Promise<string> {
  const [sub, id] = args;
  if (sub === 'set') return setCommand(options.raw ?? args, options.yes);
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
