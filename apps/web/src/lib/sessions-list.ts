/* Pure helpers of the Sessions list, shared by the server reader, the page and their tests. */

/** Rows per page the Sessions list offers. The first one is the default. */
export const SESSIONS_PAGE_SIZES = [25, 50, 100] as const;
export const SESSIONS_PAGE_SIZE = SESSIONS_PAGE_SIZES[0];

/** `?size=` of `/sessions` → rows per page. Anything not offered falls back to the default. */
export function sessionsPageSize(param: string | undefined): number {
  const n = Number(param);
  return (SESSIONS_PAGE_SIZES as readonly number[]).includes(n) ? n : SESSIONS_PAGE_SIZE;
}

const UNITS = ['', 'K', 'M', 'B', 'T'] as const;

/** 4388714 → "4.4M", 632410 → "632K", 98213 → "98.2K", 950 → "950". One decimal below 100 of a unit, none above. */
export function compactTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n < 1000) return String(Math.round(n));
  let unit = 0;
  let value = n;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  let shown = value < 100 ? Math.round(value * 10) / 10 : Math.round(value);
  // 999,960 rounds to 1000K: show it as 1M instead.
  if (shown >= 1000 && unit < UNITS.length - 1) {
    unit += 1;
    shown = 1;
  }
  return `${String(shown)}${UNITS[unit]}`;
}

/** Columns the list can be ordered by (`?sort=`). Same keys as `SESSION_SORT_KEYS` of @acc/db. */
export const SESSIONS_SORT_KEYS = ['started', 'duration', 'turns', 'calls', 'files', 'tokens'] as const;
export type SessionsSortKey = (typeof SESSIONS_SORT_KEYS)[number];
export interface SessionsSort {
  key: SessionsSortKey;
  desc: boolean;
}

/** `?sort=tokens&dir=asc` → `{ key: 'tokens', desc: false }`. No or an unknown key → null (live first, newest first). */
export function sessionsSort(sort: string | undefined, dir: string | undefined): SessionsSort | null {
  if (!sort || !(SESSIONS_SORT_KEYS as readonly string[]).includes(sort)) return null;
  return { key: sort as SessionsSortKey, desc: dir !== 'asc' };
}

/** Exact length for the hover of the Duration cell: 45s, 14m 32s, 2h 04m 12s. */
export function fullDuration(ms: number): string {
  const total = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

/** The table's sorting state (one column at most) for a list sort. */
export function sortingOf(sort: SessionsSort | null): { id: string; desc: boolean }[] {
  return sort ? [{ id: sort.key, desc: sort.desc }] : [];
}

/** The list sort for a table sorting state; a column the server cannot order by is ignored. */
export function sortOf(sorting: readonly { id: string; desc: boolean }[]): SessionsSort | null {
  const first = sorting[0];
  return first ? sessionsSort(first.id, first.desc ? 'desc' : 'asc') : null;
}
