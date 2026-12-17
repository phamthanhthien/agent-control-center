/* Pure helpers of the DataTable component (apps/web/src/components/ui/data-table.tsx), kept apart for tests. */

/** Column id → shown. A column missing from the map is shown. */
export type ColumnVisibility = Record<string, boolean>;

/**
 * Column visibility saved in localStorage, laid over the defaults. Only the given column ids and boolean values are
 * kept, so a renamed or removed column, or a hand-edited value, cannot hide a column for good. Bad JSON gives the
 * defaults.
 */
export function readColumnVisibility(raw: string | null | undefined, ids: readonly string[], defaults: ColumnVisibility = {}): ColumnVisibility {
  const out: ColumnVisibility = {};
  for (const id of ids) if (typeof defaults[id] === 'boolean') out[id] = defaults[id];
  if (!raw) return out;
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return out;
  for (const id of ids) {
    const value = (saved as Record<string, unknown>)[id];
    if (typeof value === 'boolean') out[id] = value;
  }
  return out;
}

/** Text to save: only the columns whose visibility differs from the default, so new defaults still reach old users. */
export function writeColumnVisibility(visibility: ColumnVisibility, defaults: ColumnVisibility = {}): string {
  const diff: ColumnVisibility = {};
  for (const [id, shown] of Object.entries(visibility)) if (shown !== (defaults[id] ?? true)) diff[id] = shown;
  return JSON.stringify(diff);
}
