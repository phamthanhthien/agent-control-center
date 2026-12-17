// Fails when the files `npm pack` would publish include anything personal, a native binary or `sharp`.
// Usage: node scripts/check-pack.mjs [--json <file with the output of npm pack --dry-run --json>]
// Without --json it runs `npm pack --dry-run --json --ignore-scripts` (build first: `pnpm build`, or `prepack` for the dashboard).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { findBudgetProblems } from './check-pack-budget.mjs';
import { findProblems } from './check-pack-rules.mjs';

const pkgDir = path.join(import.meta.dirname, '..');

function listFiles() {
  const at = process.argv.indexOf('--json');
  let raw;
  if (at !== -1) raw = readFileSync(process.argv[at + 1], 'utf8');
  else {
    const run = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: pkgDir,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (run.status !== 0) {
      process.stderr.write(run.stderr);
      process.exit(run.status ?? 1);
    }
    raw = run.stdout;
  }
  const parsed = JSON.parse(raw);
  const entry = Array.isArray(parsed) ? parsed[0] : parsed;
  return { files: entry.files.map((file) => file.path.replaceAll('\\', '/')), size: entry.size, unpackedSize: entry.unpackedSize };
}

const { files, size, unpackedSize } = listFiles();
const problems = findProblems(files);
const budget = JSON.parse(readFileSync(path.join(import.meta.dirname, 'pack-budget.json'), 'utf8'));
problems.push(...findBudgetProblems({ files, size, unpackedSize }, budget));
// Profiles are personal setup data: they live in <ACC_HOME>/machine.yaml, never in the packaged config.
try {
  const packagedConfig = readFileSync(path.join(pkgDir, 'pack', 'acc.config.yaml'), 'utf8');
  if (/^profiles\s*:/m.test(packagedConfig)) problems.push('pack/acc.config.yaml: has a profiles: key (personal profiles belong in ~/.acc/machine.yaml)');
} catch {
  // A missing pack/acc.config.yaml is reported above when --json lists no such file.
}

process.stdout.write(`${files.length} files, ${size} bytes packed, ${unpackedSize} bytes unpacked\n`);
if (problems.length > 0) {
  process.stderr.write(`pack check failed:\n${problems.map((line) => `  ${line}`).join('\n')}\n`);
  process.exit(1);
}
process.stdout.write('pack check ok\n');
