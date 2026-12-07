/** Lower-case words joined by dashes, at most 40 characters. Accents are dropped; an empty result is `session`. */
export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'session';
}

/** `acc/<slug-of-title>-<4 chars>`. The suffix keeps two sessions with the same title apart. */
export function defaultBranchName(title: string, suffix: string): string {
  return `acc/${slugify(title)}-${suffix}`;
}

/** Four random characters for the suffix. Call it once per dialog, not on every render. */
export function branchSuffix(): string {
  return Math.random().toString(36).slice(2, 6).padEnd(4, '0');
}
