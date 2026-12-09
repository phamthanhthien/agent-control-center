/**
 * Reads what was dropped on the page: loose files, a folder (walked through the entries API) or a .zip. Every file keeps its
 * path relative to the dropped folder. `node_modules` and `.git` are skipped, and the walk stops when the total passes the
 * limits, so a dropped home folder cannot freeze the tab. The server checks everything again.
 */

export interface DroppedFile {
  file: File;
  path: string;
}

export const DROP_MAX_FILES = 20_000;
export const DROP_MAX_BYTES = 64 * 1024 * 1024;
const SKIP = new Set(['node_modules', '.git']);

export class DropTooBigError extends Error {}

interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (file: File) => void, fail: (error: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: FsEntry[]) => void, fail: (error: unknown) => void) => void };
}

function readFile(entry: FsEntry): Promise<File> {
  return new Promise((resolve, reject) => (entry.file ? entry.file(resolve, reject) : reject(new Error('Not a file'))));
}

async function readAll(entry: FsEntry): Promise<FsEntry[]> {
  const reader = entry.createReader?.();
  if (!reader) return [];
  const all: FsEntry[] = [];
  for (;;) {
    const batch = await new Promise<FsEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

export async function readDropped(transfer: DataTransfer): Promise<DroppedFile[]> {
  const out: DroppedFile[] = [];
  let bytes = 0;
  const add = (file: File, path: string): void => {
    bytes += file.size;
    if (out.length + 1 > DROP_MAX_FILES || bytes > DROP_MAX_BYTES) throw new DropTooBigError('too big');
    out.push({ file, path });
  };
  const walk = async (entry: FsEntry, prefix: string): Promise<void> => {
    if (SKIP.has(entry.name)) return;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isFile) add(await readFile(entry), path);
    else if (entry.isDirectory) for (const child of await readAll(entry)) await walk(child, path);
  };
  const items = [...transfer.items];
  const entries = items.map((item) =>
    item.kind === 'file' ? (item as DataTransferItem & { webkitGetAsEntry?: () => FsEntry | null }).webkitGetAsEntry?.() : null
  );
  if (entries.some(Boolean)) {
    for (const entry of entries) if (entry) await walk(entry, '');
    return out;
  }
  for (const file of transfer.files) add(file, file.name);
  return out;
}

/** Files from an `<input type="file">`. A folder pick carries `webkitRelativePath`. */
export function readPicked(list: FileList | null): DroppedFile[] {
  const out: DroppedFile[] = [];
  let bytes = 0;
  for (const file of list ? [...list] : []) {
    const path = file.webkitRelativePath || file.name;
    if (path.split('/').some((part) => SKIP.has(part))) continue;
    bytes += file.size;
    if (out.length + 1 > DROP_MAX_FILES || bytes > DROP_MAX_BYTES) throw new DropTooBigError('too big');
    out.push({ file, path });
  }
  return out;
}
