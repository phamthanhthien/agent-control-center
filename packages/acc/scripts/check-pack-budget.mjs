// Size budget for the packed tarball. Used by check-pack.mjs and its test.
// The baseline lives in pack-budget.json; a pack may grow by `tolerancePercent` before the check fails.

/** The baseline row that applies: the dashboard is part of the tarball only when `prepack` built it. */
export function pickBaseline(files, budget) {
  return files.some((file) => file.startsWith('dashboard/')) ? budget.withDashboard : budget.withoutDashboard;
}

/** Problems when the packed or unpacked size is over the baseline plus tolerance (empty when within budget). */
export function findBudgetProblems({ files, size, unpackedSize }, budget) {
  const baseline = pickBaseline(files, budget);
  const factor = 1 + budget.tolerancePercent / 100;
  const problems = [];
  for (const [label, actual, base] of [
    ['packed size', size, baseline.packedBytes],
    ['unpacked size', unpackedSize, baseline.unpackedBytes],
  ]) {
    const limit = Math.floor(base * factor);
    if (actual > limit) problems.push(`${label} ${actual} bytes is over the budget ${limit} (baseline ${base} + ${budget.tolerancePercent}%)`);
  }
  return problems;
}
