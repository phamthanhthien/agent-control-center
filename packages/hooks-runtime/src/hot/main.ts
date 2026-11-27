import { writeSync } from 'node:fs';
import { handoffStdout, requestTick } from './handoff.js';
import { HARD_TIMEOUT_MS, runHook, stdoutFor } from './run.js';
import { accHomeDir } from './spool.js';

const argv = process.argv.slice(2);
let finished = false;

function finish(root?: string, sessionKey?: string | null): void {
  if (finished) return;
  finished = true;
  try {
    // Session start / first Cursor prompt may print the repo handoff (docs/spec-handoff.md §6); else the tool's default.
    const handoff = handoffStdout(argv[0] ?? '', argv[1] ?? '', accHomeDir(process.env), root ?? process.cwd(), Date.now(), sessionKey);
    const out = handoff || stdoutFor(argv[0] ?? '', argv[1] ?? '');
    if (out) writeSync(1, out);
    requestTick(argv[0] ?? '', argv[1] ?? '', accHomeDir(process.env), root ?? process.cwd(), Date.now());
  } catch {
    // A closed stdout must not change the exit code.
  }
  process.exit(0);
}

setTimeout(() => finish(), HARD_TIMEOUT_MS).unref();
runHook(argv, process.env, process.stdin, { clock: () => performance.now() }).then(
  (events) => finish(events[0]?.root, events[0]?.sessionKey),
  () => finish()
);
