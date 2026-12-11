import { writeSync } from 'node:fs';
import { handoffStdout, requestTick } from './handoff.js';
import { mcpNoteStdout, mcpRepairNote } from './mcpRepair.js';
import { guardAllowOutput } from './guard.js';
import { GUARD_TIMEOUT_MS, HARD_TIMEOUT_MS, isGuardDecision, runGuardDecision, runHook, stdoutFor } from './run.js';
import { accHomeDir } from './spool.js';

const argv = process.argv.slice(2);
let finished = false;

function finish(root?: string, sessionKey?: string | null): void {
  if (finished) return;
  finished = true;
  try {
    // Session start / first Cursor prompt may print the repo handoff; else the tool's default.
    // At session start, repair a stale ACC entry in the user-level MCP files and tell the agent in one line.
    const note = mcpRepairNote(argv[0] ?? '', argv[1] ?? '', accHomeDir(process.env));
    const handoff = handoffStdout(argv[0] ?? '', argv[1] ?? '', accHomeDir(process.env), root ?? process.cwd(), Date.now(), sessionKey, note);
    const out = handoff || mcpNoteStdout(argv[0] ?? '', argv[1] ?? '', note) || stdoutFor(argv[0] ?? '', argv[1] ?? '');
    if (out) writeSync(1, out);
    requestTick(argv[0] ?? '', argv[1] ?? '', accHomeDir(process.env), root ?? process.cwd(), Date.now());
  } catch {
    // A closed stdout must not change the exit code.
  }
  process.exit(0);
}

function finishGuard(outcome: { stdout: string; stderr: string; code: number }): void {
  if (finished) return;
  finished = true;
  try {
    if (outcome.stdout) writeSync(1, outcome.stdout);
    if (outcome.stderr) writeSync(2, outcome.stderr);
  } catch {
    // A closed pipe must not turn a decision into a failure.
  }
  process.exit(outcome.code);
}

if (isGuardDecision(argv[0] ?? '', argv[1] ?? '')) {
  // Decision hooks never touch the spool. When the timer wins, the call is allowed.
  setTimeout(() => finishGuard(guardAllowOutput(argv[0] ?? '')), GUARD_TIMEOUT_MS).unref();
  runGuardDecision(argv, process.env, process.stdin).then(finishGuard, () => finishGuard(guardAllowOutput(argv[0] ?? '')));
} else {
  setTimeout(() => finish(), HARD_TIMEOUT_MS).unref();
  runHook(argv, process.env, process.stdin, { clock: () => performance.now() }).then(
    (events) => finish(events[0]?.root, events[0]?.sessionKey),
    () => finish()
  );
}
