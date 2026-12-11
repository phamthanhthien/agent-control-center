/** `/Users/me/Personal/acc` as `~/Personal/acc`. A path outside the home folder, or a Windows path, is returned as it is. */
export function shortPath(full: string, home: string): string {
  if (!home) return full;
  const slash = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = slash(home);
  const target = slash(full);
  const windows = /^[A-Za-z]:/.test(base);
  const same = windows ? target.toLowerCase() === base.toLowerCase() : target === base;
  const inside = windows ? target.toLowerCase().startsWith(`${base.toLowerCase()}/`) : target.startsWith(`${base}/`);
  if (same) return '~';
  return inside ? `~${target.slice(base.length)}` : full;
}

/**
 * The name to show for the workspace a session row names. Sessions recorded before a workspace was renamed or merged can carry an
 * old id; one that is not registered is matched to a registered workspace whose folder has that name, else it is shown as it is.
 */
export function workspaceName(id: string, known: { id: string; path: string }[]): string {
  if (known.some((w) => w.id === id)) return id;
  const folder = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? '';
  return known.find((w) => folder(w.path) === id)?.id ?? id;
}
