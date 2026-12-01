import { TRASH_DAYS } from '@acc/db';
import { deleteWorkspace, deletedWorkspaces, readWorkspace, restoreDeletedWorkspace, setDisabled } from './workspace.js';

export const WORKSPACE_USAGE = `Usage:
  acc workspace disable <id>     stop syncing this repo; its files stay
  acc workspace enable <id>      sync it again
  acc workspace delete <id> --yes
                                 remove the files ACC wrote into the repo, take it out of the hooks and hide its
                                 sessions, memories and history for ${TRASH_DAYS} days, then delete them for good
  acc workspace undelete <id>    bring a deleted workspace back within ${TRASH_DAYS} days (then run acc sync <repo>)
  acc workspace deleted          list deleted workspaces
`;

export async function workspaceCommand(args: string[], options: { yes: boolean }): Promise<string> {
  const [sub, id] = args;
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
