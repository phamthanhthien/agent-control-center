/*
 * Context budget rules, the same as `@acc/core` (budget/thresholds.ts), which a browser app cannot import because the
 * package reads files. The server sends the limits in use; these defaults only label what a limit would be without a change.
 */

export interface BudgetLimits {
  rules: number;
  skills: number;
  total: number;
  bundleSkills: number;
}

export const THRESHOLD_KEYS = ['rules', 'skills', 'total', 'bundleSkills'] as const;
export const DEFAULT_THRESHOLDS: BudgetLimits = { rules: 5000, skills: 3000, total: 15000, bundleSkills: 10 };

export type Level = 'ok' | 'warn' | 'over';

/** Share of a limit at which a bar turns to a warning. */
export const WARN_SHARE = 0.8;

/** A limit of 0 (or less) switches the check off. */
export function levelOf(tokens: number, limit: number): Level {
  if (!(limit > 0)) return 'ok';
  if (tokens > limit) return 'over';
  return tokens >= limit * WARN_SHARE ? 'warn' : 'ok';
}

export const nf = (value: number): string => value.toLocaleString('en-US');

export interface TrendPoint {
  day: string;
  total: number;
}

/** The first and last point of a trend and the change between them; null when there are fewer than two points. */
export function trendChange(points: TrendPoint[]): { first: TrendPoint; last: TrendPoint; delta: number } | null {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 2) return null;
  return { first, last, delta: last.total - first.total };
}

/** `x,y` pairs of a polyline that fits `points` in a `width` by `height` box, oldest first (flat line when all values are equal). */
export function sparkPath(points: TrendPoint[], width: number, height: number): string {
  if (points.length === 0) return '';
  const values = points.map((point) => point.total);
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const step = points.length > 1 ? width / (points.length - 1) : 0;
  return points
    .map((point, i) => {
      const y = span === 0 ? height / 2 : height - ((point.total - min) / span) * height;
      return `${(i * step).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
