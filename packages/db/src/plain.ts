/*
 * node:sqlite (`DatabaseSync`) returns rows as null-prototype objects. Next.js refuses to pass such objects (or classes)
 * from a Server Component to a Client Component ("Only plain objects ... can be passed to Client Components"). Reader
 * functions that hand rows to the dashboard must normalize them first. `plainRow`/`plainRows` rebuild each row (and any
 * nested plain object or array) with `Object.prototype`, so the result is safe to serialize across the RSC boundary.
 */

type Plain<T> = T extends readonly (infer E)[] ? Plain<E>[] : T extends object ? { [K in keyof T]: Plain<T[K]> } : T;

/**
 * Deep-copy a value so every object it contains has `Object.prototype`. Null-prototype objects (node:sqlite rows) become
 * plain objects; arrays are copied element by element. Primitives, `null`, `Date`, and other built-ins are returned as is.
 */
export function toPlain<T>(value: T): Plain<T> {
  if (value === null || typeof value !== 'object') return value as Plain<T>;
  if (Array.isArray(value)) return value.map((item) => toPlain(item)) as Plain<T>;
  // Leave built-ins (Date, etc.) alone; only rebuild plain/null-prototype records.
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return value as Plain<T>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    out[key] = toPlain((value as Record<string, unknown>)[key]);
  }
  return out as Plain<T>;
}

/** `toPlain` for an array of rows: every row (and its nested values) gets `Object.prototype`. */
export function plainRows<T>(rows: readonly T[]): Plain<T>[] {
  return rows.map((row) => toPlain(row));
}

/** `toPlain` for a single row, keeping `null`/`undefined` through. */
export function plainRow<T>(row: T): Plain<T> {
  return toPlain(row);
}
