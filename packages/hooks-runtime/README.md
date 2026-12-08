# @acc/hooks-runtime

Cross-platform Node scripts for agent hooks (the hot path every hook event runs through), built into one bundled `acc-hook.mjs`.

## Hot path benchmark

`pnpm --filter @acc/hooks-runtime exec node scripts/bench.mjs [runs] [--enforce] [--slow-ms <n>]` runs the bundled hook for
the cursor and hermes payloads. CI uses `100 --enforce`.

It measures what ACC adds, not how fast the machine is. A cold Node start takes 35 ms on an idle laptop and 100 ms when the
machine is busy, so an absolute ceiling fails on load that has nothing to do with ACC.

- Every target run is interleaved with a bare `node -e ""` run (same spawn options) in the same loop, so both see the same load.
- 5 warm-up loops are discarded.
- The verdict (`src/bench-verdict.ts`, unit tested) is on the overhead: target minus bare node, at p50 and at p95.
- An absolute p95 cap stays as a generous sanity check only.
- With `--enforce`, a failure on a busy machine (load1 per CPU above 0.5) runs the bench once more, and the output says so.
  A hook that is really slow fails both passes.
- The output lists p50 and p95 of both, the load average, the budget and the verdict.
- `--slow-ms <n>` delays the hook by `n` ms through a wrapper written next to the bundle. It only exists to prove that the bench
  fails on a slow hook; the shipped hook has no such switch.

| Budget (ms)       | macOS, Linux | Windows |
| ----------------- | ------------ | ------- |
| overhead p50      | 25           | 40      |
| overhead p95      | 35           | 60      |
| absolute p95 cap  | 300          | 500     |

Numbers on a developer Mac (8 CPUs): the hook adds about 8 to 10 ms at p50 and 10 to 18 ms at p95, idle or at load 15 to 17
(bare node itself went from 34 ms to 52 ms p50 and from 46 ms to 97 ms p95). A hook slowed by 40 ms shows 52 ms overhead at p50
and 47 to 58 ms at p95, so it fails both budgets. The budgets are about twice the normal overhead on macOS. The Windows budget is wider because process start and antivirus scanning there add more variance. It is an estimate: it
was not measured on a Windows runner yet. Read the first CI output (the bench prints both overheads) and tighten it.
