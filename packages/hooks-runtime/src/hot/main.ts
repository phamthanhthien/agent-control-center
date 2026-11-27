import { writeSync } from 'node:fs';
import { handoffStdout, requestTick } from './handoff.js';
import { HARD_TIMEOUT_MS, runHook, stdoutFor } from './run.js';
import { accHomeDir } from './spool.js';

const argv = process.argv.slice(2);
let finished = false;

function finish(root?: string): void {
  if (finished) return;
  finished = true;
  try {
    // A session start may print the repo's handoff (docs/spec-handoff.md §6); everything else prints what its tool expects.
    const handoff = handoffStdout(argv[0] ?? '', argv[1] ?? '', accHomeDir(process.env), root ?? process.cwd(), Date.now());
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
  (events) => finish(events[0]?.root),
  () => finish()
);
