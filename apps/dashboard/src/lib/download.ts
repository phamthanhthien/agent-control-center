/** File name and MIME type of a memory export. */
export function memoryExportFile(format: 'json' | 'md', repo?: string): { name: string; mime: string } {
  const scope = repo ? repo.replace(/[^A-Za-z0-9._-]/g, '_') : 'all';
  return format === 'md'
    ? { name: `acc-memory-${scope}.md`, mime: 'text/markdown;charset=utf-8' }
    : { name: `acc-memory-${scope}.json`, mime: 'application/json;charset=utf-8' };
}

/** Saves `text` as a file through a temporary link. Runs in the browser only. */
export function downloadText(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // The click starts the download synchronously; the URL can go right after.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
