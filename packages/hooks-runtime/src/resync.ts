import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const target = process.argv[2] ?? 'cursor';
const acc = process.argv[3];

try {
  if (acc && existsSync(acc)) {
    // `--if-registered`: a user-scope hook (kiro-cli agent, ~/.cursor) starts in any folder; only sync known workspaces.
    execFileSync(process.execPath, [acc, 'sync', '--quiet', '--if-registered'], { stdio: 'ignore' });
  } else {
    execFileSync('acc', ['sync', '--quiet', '--if-registered'], { stdio: 'ignore' });
  }
} catch {
  // Hooks must not fail the agent session.
}

if (target === 'cursor' || target === 'codex') process.stdout.write('{}\n');
process.exit(0);
