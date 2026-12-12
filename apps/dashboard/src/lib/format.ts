/* Pure formatters shared by the pages. */

/** 24m, 1h 04m, 45s. */
export function fmtDur(ms: number): string {
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

export type AgoUnit = { key: 'now' } | { key: 'min' | 'hr' | 'day'; n: number } | { key: 'yesterday' };

/** How long ago `iso` was, relative to `nowMs`, as a dictionary unit (`m.rel.*`). Null for no time. */
export function agoUnit(iso: string | null | undefined, nowMs: number): AgoUnit | null {
  if (!iso) return null;
  const mins = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60000));
  if (mins < 1) return { key: 'now' };
  if (mins < 60) return { key: 'min', n: mins };
  if (mins < 1440) return { key: 'hr', n: Math.round(mins / 60) };
  const days = Math.round(mins / 1440);
  return days === 1 ? { key: 'yesterday' } : { key: 'day', n: days };
}

/** Short "x ago" of the hook health table: <1m, 12m, 3h, 2d. */
export function shortAgo(iso: string, nowMs: number): string {
  const mins = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60000));
  return mins < 1 ? '<1m' : mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** Local HH:mm of an ISO time. */
export function clock(iso: string): string {
  const d = new Date(iso);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** Context budget estimate as shown in the Overview: 950, 1.2k. */
export function fmtTokens(total: number): string {
  return total >= 1000 ? `${(total / 1000).toFixed(1)}k` : String(total);
}

/** Drop every `<...>` run in one linear scan (tooltip aria labels). */
export function stripTags(html: string): string {
  let out = '';
  let inTag = false;
  for (const char of html) {
    if (inTag) {
      if (char === '>') inTag = false;
    } else if (char === '<') inTag = true;
    else out += char;
  }
  return out;
}
