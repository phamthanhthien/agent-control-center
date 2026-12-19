import type { ConfigWriteRow } from '@acc/server-client/browser';

/* Pure helpers of Settings > Config files. */

/** The restore command of one copy, with the path quoted when a shell would split it. */
export function restoreCommand(path: string, id: string): string {
  const quoted = /^[\w@%+=:,./\\~-]+$/.test(path) ? path : `"${path.replace(/(["\\$`])/g, '\\$1')}"`;
  return `acc config restore ${quoted} --id ${id}`;
}

export type DiffLineKind = 'add' | 'del' | 'hunk' | 'meta' | 'context';

/**
 * The lines of a unified diff with how each is drawn. Everything before the first `@@` is header (`Index`, `---`, `+++`);
 * after it, a line that starts with `-` or `+` is a change even when the file's own text starts with `--`.
 */
export function diffLines(diff: string): { kind: DiffLineKind; text: string }[] {
  const lines = diff.replace(/\r?\n$/, '').split(/\r?\n/);
  let inHunk = false;
  return lines.map((text) => {
    if (text.startsWith('@@')) {
      inHunk = true;
      return { kind: 'hunk', text };
    }
    if (!inHunk) return { kind: 'meta', text };
    return { kind: text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : 'context', text };
  });
}
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

/** Badge kind of a write-log status: a refused write is an error, a written one is shown as done. */
export function writeStatusKind(status: ConfigWriteRow['status']): 'synced' | 'disabled' | 'error' {
  return status === 'refused' ? 'error' : status === 'written' ? 'synced' : 'disabled';
}
