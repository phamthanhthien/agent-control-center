import { writeSync } from 'node:fs';
import { HARD_TIMEOUT_MS, runHook, stdoutFor } from './run.js';

const argv = process.argv.slice(2);
let finished = false;

function finish(): void {
  if (finished) return;
  finished = true;
  try {
    const out = stdoutFor(argv[0] ?? '', argv[1] ?? '');
    if (out) writeSync(1, out);
  } catch {
    // A closed stdout must not change the exit code.
  }
  process.exit(0);
}

setTimeout(finish, HARD_TIMEOUT_MS).unref();
runHook(argv, process.env, process.stdin, { clock: () => performance.now() }).then(finish, finish);
