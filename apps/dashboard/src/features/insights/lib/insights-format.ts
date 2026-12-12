import { DASH } from '../../../lib/glyphs';

/** A failure rate as a percent: `10.0%`, `0.05%` for a rate under 0.1 percent, a dash when there were no calls. */
export function percent(rate: number | null): string {
  return rate === null ? DASH : `${(rate * 100).toFixed(rate > 0 && rate < 0.001 ? 2 : 1)}%`;
}

/** Milliseconds as `640 ms`, `1.5s`, `2m 05s`. */
export function fmtMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec >= 10 ? Math.round(sec) : Math.round(sec * 10) / 10}s`;
  const total = Math.round(sec);
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`;
}

/** Share of `value` in `max`, 0 to 100, with at least 2 percent for a non-zero value so its bar stays visible. */
export function barPercent(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.max(2, Math.min(100, Math.round((value / max) * 100)));
}
