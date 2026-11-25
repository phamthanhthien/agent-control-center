import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const target = process.argv[2] ?? 'cursor';
const acc = process.argv[3];

try {
  if (acc && existsSync(acc)) {
    execFileSync(process.execPath, [acc, 'sync', '--quiet'], { stdio: 'ignore' });
  } else {
    execFileSync('acc', ['sync', '--quiet'], { stdio: 'ignore' });
  }
} catch {
  // Hooks must not fail the agent session.
}

if (target === 'cursor' || target === 'codex') process.stdout.write('{}\n');
process.exit(0);
