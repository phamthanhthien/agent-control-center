import { syncRepo } from '@acc/cli';

const target = process.argv[2] ?? 'cursor';

try {
  await syncRepo(process.cwd());
} catch {
  // Hooks must not fail the agent session.
}

if (target === 'cursor' || target === 'codex') process.stdout.write('{}\n');
process.exit(0);
