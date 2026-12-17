// Hot path benchmark. Runs the bundled hook N times against a temp ACC_HOME.
// Usage: node scripts/bench.mjs [runs] [--enforce] [--slow-ms <n>]
// Every target run is interleaved with a bare `node -e ""` run, so the verdict is on what the hook adds over a Node start
// (see src/bench-verdict.ts and the README). `--slow-ms` delays the hook by <n> ms: it exists to prove the bench fails on a slow hook.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import { bundleHook } from '../dist/bundle.js';
import { budgetFor, judge, shouldRetry } from '../dist/bench-verdict.js';

const runs = Number(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 200);
const enforce = process.argv.includes('--enforce');
const slowIndex = process.argv.indexOf('--slow-ms');
const slowMs = slowIndex >= 0 ? Number(process.argv[slowIndex + 1]) : 0;
const WARMUP = 5;
const home = mkdtempSync(path.join(tmpdir(), 'acc-bench-'));
mkdirSync(path.join(home, 'bin'), { recursive: true });
const hookFile = path.join(home, 'bin', 'acc-hook.mjs');
writeFileSync(hookFile, bundleHook());
// With --slow-ms the process runs a wrapper that waits, then loads the real hook in the same process.
const slowShim = path.join(home, 'bin', 'acc-hook-slow.mjs');
writeFileSync(
  slowShim,
  `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${slowMs});\nawait import(${JSON.stringify(pathToFileURL(hookFile).href)});\n`
);
const shim = slowMs > 0 ? slowShim : hookFile;
const payload = JSON.stringify({
  conversation_id: 'bench',
  generation_id: 'g1',
  workspace_roots: ['/tmp/ws'],
  file_path: '/tmp/ws/src/a.ts',
  edits: [{ old_string: 'a', new_string: 'b' }],
});
const hermesPayload = JSON.stringify({
  hook_event_name: 'post_tool_call',
  tool_name: 'terminal',
  tool_input: { command: 'cd /tmp/ws && pnpm test' },
  session_id: 'bench',
  cwd: '/tmp/ws',
  profile: 'default',
  extra: { result: '{"output":"ok","exit_code":0}', duration_ms: 1200, tool_call_id: 'c1' },
});
const env = { ...process.env, ACC_HOME: home };
// Loop guard: a decision hook with no state (the allow path, the common one) and one at the threshold (the block path).
const guardAllow = JSON.stringify({ session_id: 'bench-allow', cwd: '/tmp/ws', tool_name: 'Bash', tool_input: { command: 'pnpm test' } });
const guardBlock = JSON.stringify({ session_id: 'bench-block', cwd: '/tmp/ws', tool_name: 'Bash', tool_input: { command: 'pnpm test' } });
const guardFailure = (n) =>
  JSON.stringify({
    session_id: 'bench-block',
    cwd: '/tmp/ws',
    tool_name: 'Bash',
    tool_use_id: `f${n}`,
    tool_input: { command: 'pnpm test' },
    error: 'Exit code 1',
  });
for (let i = 0; i < 3; i += 1) spawnSync(process.execPath, [shim, 'claude-code', 'PostToolUseFailure'], { input: guardFailure(i), env });
const targets = [
  { name: 'cursor', args: ['cursor', 'afterFileEdit'], input: payload },
  { name: 'hermes', args: ['hermes', 'post_tool_call'], input: hermesPayload },
  { name: 'claude-code PreToolUse', args: ['claude-code', 'PreToolUse'], input: guardAllow },
  { name: 'claude-code PreToolUse block', args: ['claude-code', 'PreToolUse'], input: guardBlock },
];
function once(command, input) {
  const start = process.hrtime.bigint();
  const result = spawnSync(process.execPath, command, { input, env });
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  if (result.status !== 0) throw new Error(`${command.join(' ')} exited ${result.status}`);
  return ms;
}
const BARE = ['-e', ''];

// One pass: warm-up runs are discarded, then each loop times every target and a bare node start back to back.
function pass() {
  for (let i = 0; i < WARMUP; i += 1) {
    for (const target of targets) once([shim, ...target.args], target.input);
    once(BARE, '');
  }
  const times = Object.fromEntries(targets.map((target) => [target.name, []]));
  const baseline = Object.fromEntries(targets.map((target) => [target.name, []]));
  for (let i = 0; i < runs; i += 1) {
    for (const target of targets) {
      baseline[target.name].push(once(BARE, ''));
      times[target.name].push(once([shim, ...target.args], target.input));
    }
  }
  const budget = budgetFor(process.platform);
  const load = loadavg()[0];
  const verdicts = targets.map((target) => judge(target.name, times[target.name], baseline[target.name], budget));
  return { budget, load, verdicts };
}

function report(result, label) {
  const { budget, load, verdicts } = result;
  process.stdout.write(
    `${label}hook bench runs=${runs} warmup=${WARMUP} load1=${load.toFixed(1)} cpus=${cpus().length}` +
      ` budget: overhead p50<=${budget.overheadP50Ms}ms p95<=${budget.overheadP95Ms}ms, p95<=${budget.absoluteP95Ms}ms${slowMs > 0 ? ` (hook slowed by ${slowMs}ms)` : ''}\n`
  );
  for (const v of verdicts) {
    process.stdout.write(
      `  ${v.name}: p50=${v.p50.toFixed(1)}ms p95=${v.p95.toFixed(1)}ms | bare node p50=${v.baselineP50.toFixed(1)}ms p95=${v.baselineP95.toFixed(1)}ms` +
        ` | overhead p50=${v.overheadP50.toFixed(1)}ms p95=${v.overheadP95.toFixed(1)}ms | ${v.ok ? 'ok' : 'FAIL'}\n`
    );
  }
}

let result = pass();
report(result, '');
let failed = result.verdicts.some((v) => !v.ok);
if (shouldRetry(failed && enforce, result.load / cpus().length, false)) {
  process.stdout.write(`the machine is busy (load1 ${result.load.toFixed(1)} on ${cpus().length} cpus): running the bench once more\n`);
  result = pass();
  report(result, 'retry: ');
  failed = result.verdicts.some((v) => !v.ok);
}
process.stdout.write(`verdict: ${failed ? 'FAIL' : 'ok'}\n`);
if (enforce && failed) {
  for (const v of result.verdicts) for (const reason of v.reasons) process.stderr.write(`${reason}\n`);
  process.exit(1);
}
