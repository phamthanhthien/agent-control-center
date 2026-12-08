/**
 * Verdict of the hook hot-path benchmark (scripts/bench.mjs). Pure functions, so a unit test can prove that a slow hook fails.
 *
 * The bench measures what ACC adds, not how fast the machine is: every target run is interleaved with a bare `node -e ""` run
 * (same flags), and the verdict is made on the difference. A busy machine slows both numbers; a slow hook only slows the target.
 */

export interface BenchBudget {
  /** The hook may add at most this many ms at the median. The median barely moves with load, so it catches a steady slowdown. */
  overheadP50Ms: number;
  /** The hook may add at most this many ms over a bare Node start at p95 (target p95 minus baseline p95). */
  overheadP95Ms: number;
  /** Generous sanity cap on the absolute p95. It only catches a hook that is wildly slow even when the machine is idle. */
  absoluteP95Ms: number;
}

/** Budgets by platform. See packages/hooks-runtime/README.md for how the numbers were chosen. */
export function budgetFor(platform: NodeJS.Platform): BenchBudget {
  return platform === 'win32' ? { overheadP50Ms: 40, overheadP95Ms: 60, absoluteP95Ms: 500 } : { overheadP50Ms: 25, overheadP95Ms: 35, absoluteP95Ms: 300 };
}

export function percentile(list: readonly number[], q: number): number {
  if (list.length === 0) return Number.NaN;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)] ?? Number.NaN;
}

export interface BenchVerdict {
  name: string;
  p50: number;
  p95: number;
  baselineP50: number;
  baselineP95: number;
  overheadP50: number;
  overheadP95: number;
  ok: boolean;
  reasons: string[];
}

/** Compare one target's timings (ms) with the baseline timings taken in the same loop. */
export function judge(name: string, target: readonly number[], baseline: readonly number[], budget: BenchBudget): BenchVerdict {
  const p50 = percentile(target, 0.5);
  const p95 = percentile(target, 0.95);
  const baselineP50 = percentile(baseline, 0.5);
  const baselineP95 = percentile(baseline, 0.95);
  const overheadP50 = p50 - baselineP50;
  const overheadP95 = p95 - baselineP95;
  const reasons: string[] = [];
  if (!(overheadP50 <= budget.overheadP50Ms)) {
    reasons.push(`${name}: overhead p50 ${overheadP50.toFixed(1)}ms is over the ${budget.overheadP50Ms}ms budget`);
  }
  if (!(overheadP95 <= budget.overheadP95Ms)) {
    reasons.push(`${name}: overhead p95 ${overheadP95.toFixed(1)}ms is over the ${budget.overheadP95Ms}ms budget`);
  }
  if (!(p95 <= budget.absoluteP95Ms)) {
    reasons.push(`${name}: p95 ${p95.toFixed(1)}ms is over the ${budget.absoluteP95Ms}ms sanity cap`);
  }
  return { name, p50, p95, baselineP50, baselineP95, overheadP50, overheadP95, ok: reasons.length === 0, reasons };
}

/** Run the bench again once when it failed on a machine that is busy: a one-off load spike is noise, a slow hook is not. */
export function shouldRetry(failed: boolean, load1PerCpu: number, alreadyRetried: boolean, threshold = 0.5): boolean {
  return failed && !alreadyRetried && load1PerCpu > threshold;
}
