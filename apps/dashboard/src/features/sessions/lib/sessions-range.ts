/*
 * Which sessions a day range keeps. Pure, so the Sessions page and its tests share it.
 * A session counts on the day of its last activity. A running or idle one is always kept: a chat opened days ago and
 * still in use must not drop out of Today, 7 or 30 days.
 */

export interface RangeRow {
  d: number;
  status: string;
}

export function isLive(row: Pick<RangeRow, 'status'>): boolean {
  return row.status === 'running' || row.status === 'idle';
}

export function inRange(row: RangeRow, range: number): boolean {
  return isLive(row) || row.d <= range;
}

/** Rows with activity today (live ones count as today). */
export function isToday(row: RangeRow): boolean {
  return isLive(row) || row.d === 0;
}
