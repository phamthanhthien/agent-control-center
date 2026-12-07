// Hot path benchmark (spec-phase1 §9.1, §18). Runs the bundled hook N times against a temp ACC_HOME.
// Usage: node scripts/bench.mjs [runs] [--enforce]
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { bundleHook } from '../dist/bundle.js';

const runs = Number(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 200);
const enforce = process.argv.includes('--enforce');
const home = mkdtempSync(path.join(tmpdir(), 'acc-bench-'));
mkdirSync(path.join(home, 'bin'), { recursive: true });
const shim = path.join(home, 'bin', 'acc-hook.mjs');
writeFileSync(shim, bundleHook());
writeFileSync(path.join(home, 'telemetry.on'), '{"shell":"program+sub"}');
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
function measure(args, input) {
  const list = [];
  for (let i = 0; i < runs; i += 1) {
    const start = process.hrtime.bigint();
    const result = spawnSync(process.execPath, [shim, ...args], { input, env: { ...process.env, ACC_HOME: home } });
    list.push(Number(process.hrtime.bigint() - start) / 1e6);
    if (result.status !== 0) throw new Error(`hook exited ${result.status}`);
  }
  return list;
}
const times = measure(['cursor', 'afterFileEdit'], payload);
const hermesTimes = measure(['hermes', 'post_tool_call'], hermesPayload);
const baseline = [];
for (let i = 0; i < 40; i += 1) {
  const start = process.hrtime.bigint();
  spawnSync(process.execPath, ['-e', '0']);
  baseline.push(Number(process.hrtime.bigint() - start) / 1e6);
}
const pct = (list, q) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(list.length * q) - 1)];
const p50 = pct(times, 0.5);
const p95 = pct(times, 0.95);
const hermesP50 = pct(hermesTimes, 0.5);
const hermesP95 = pct(hermesTimes, 0.95);
const limit = process.platform === 'win32' ? 80 : 50;
process.stdout.write(
  `hook runs=${runs} p50=${p50.toFixed(1)}ms p95=${p95.toFixed(1)}ms (bare node -e 0: p50=${pct(baseline, 0.5).toFixed(1)}ms p95=${pct(baseline, 0.95).toFixed(1)}ms; hook overhead p50=${(p50 - pct(baseline, 0.5)).toFixed(1)}ms) limit=${limit}ms\n`
);
process.stdout.write(`hermes hook runs=${runs} p50=${hermesP50.toFixed(1)}ms p95=${hermesP95.toFixed(1)}ms limit=${limit}ms\n`);
for (const [name, value] of [
  ['cursor', p95],
  ['hermes', hermesP95],
]) {
  if (enforce && value > limit * 1.2) {
    process.stderr.write(`${name} p95 ${value.toFixed(1)}ms is more than 20% over the ${limit}ms target\n`);
    process.exit(1);
  }
}
