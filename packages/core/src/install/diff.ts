/**
 * A small line diff for the update preview. Longest-common-subsequence on lines, output in unified style with three
 * lines of context. Inputs are capped, so a huge file cannot stall the dashboard.
 */

export interface DiffResult {
  /** Unified diff text, empty when the texts are equal. */
  text: string;
  added: number;
  removed: number;
  /** True when the output was cut at `maxLines`. */
  truncated: boolean;
}

const MAX_INPUT_LINES = 2000;

type Op = { op: ' ' | '+' | '-'; line: string };

function lcsOps(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const table: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ op: ' ', line: a[i]! });
      i += 1;
      j += 1;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
      ops.push({ op: '-', line: a[i]! });
      i += 1;
    } else {
      ops.push({ op: '+', line: b[j]! });
      j += 1;
    }
  }
  while (i < n) ops.push({ op: '-', line: a[i++]! });
  while (j < m) ops.push({ op: '+', line: b[j++]! });
  return ops;
}

export function unifiedDiff(before: string, after: string, options: { context?: number; maxLines?: number } = {}): DiffResult {
  const context = options.context ?? 3;
  const maxLines = options.maxLines ?? 400;
  if (before === after) return { text: '', added: 0, removed: 0, truncated: false };
  const a = before.split('\n').slice(0, MAX_INPUT_LINES);
  const b = after.split('\n').slice(0, MAX_INPUT_LINES);
  const ops = lcsOps(a, b);
  const keep = new Array<boolean>(ops.length).fill(false);
  ops.forEach((entry, index) => {
    if (entry.op === ' ') return;
    for (let k = Math.max(0, index - context); k <= Math.min(ops.length - 1, index + context); k += 1) keep[k] = true;
  });
  const lines: string[] = [];
  let added = 0;
  let removed = 0;
  let gap = false;
  ops.forEach((entry, index) => {
    if (entry.op === '+') added += 1;
    if (entry.op === '-') removed += 1;
    if (!keep[index]) {
      gap = lines.length > 0;
      return;
    }
    if (gap) lines.push('@@');
    gap = false;
    lines.push(`${entry.op}${entry.line}`);
  });
  const truncated = lines.length > maxLines;
  return { text: lines.slice(0, maxLines).join('\n'), added, removed, truncated };
}
