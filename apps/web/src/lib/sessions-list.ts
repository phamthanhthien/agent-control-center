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
