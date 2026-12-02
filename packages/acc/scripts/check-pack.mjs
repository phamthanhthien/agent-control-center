// Fails when the files `npm pack` would publish include anything personal, a native binary or `sharp`.
// Usage: node scripts/check-pack.mjs [--json <file with the output of npm pack --dry-run --json>]
// Without --json it runs `npm pack --dry-run --json --ignore-scripts` (build first: `pnpm build`, or `prepack` for the dashboard).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const pkgDir = path.join(import.meta.dirname, '..');

/** Only these top-level entries may ship (`package.json` and the README/licence npm always adds). */
const ALLOWED = [/^bin\//, /^dist\//, /^pack\//, /^dashboard\//, /^package\.json$/, /^README(\.md)?$/i, /^LICENSE(\.[a-z]+)?$/i, /^CHANGELOG(\.md)?$/i];

/** Paths that must never ship, wherever they appear. */
const DENIED = [
  [/(^|\/)\.agents\//, '.agents/'],
  [/(^|\/)\.git(\/|$)/, '.git'],
  [/(^|\/)\.env(\.|$)/, '.env file'],
  [/\.(db|sqlite|sqlite3)(-wal|-shm)?$/, 'database file'],
  [/(^|\/)machine\.yaml$/, 'machine.yaml'],
  [/(^|\/)apps\/web\/src(\/|$)/, 'apps/web/src'],
  [/(^|\/)registry\/project(\/|$)/, 'project rules folder'],
  [/(^|\/)project\/[^/]+\/facts\.json$/, 'project facts'],
  // The vendored Archify skill reads its own docs/ at run time (code-analysis workflow), so those stay.
  [/^(?!pack\/registry\/tools\/vendor\/archify\/)(.*\/)?docs\//, 'docs/'],
  [/\.(test|spec)\.[cm]?[jt]sx?$/, 'test file'],
  [/(^|\/)node_modules\//, 'node_modules'],
  [/\.(node|dylib|so|dll)$/, 'native binary'],
  [/(^|\/)(sharp|@img)([-/.]|$)/, 'sharp'],
  [/(^|\/)(sharp|libvips)[-_a-z0-9]*(darwin|linux|win32)/i, 'platform binary package'],
  [/(^|\/)\.next\/(cache|dev|standalone)(\/|$)/, 'Next build cache'],
  [/\.(log|map)$/, 'log or source map'],
];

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
const problems = [];
for (const file of files) {
  const denied = DENIED.find(([pattern]) => pattern.test(file));
  if (denied) problems.push(`${file}: ${denied[1]}`);
  else if (!ALLOWED.some((pattern) => pattern.test(file))) problems.push(`${file}: not in the allow-list`);
}
// The only acc.config.yaml allowed is the packaged one.
for (const file of files) if (file.endsWith('acc.config.yaml') && file !== 'pack/acc.config.yaml') problems.push(`${file}: acc.config.yaml outside pack/`);
if (!files.includes('pack/acc.config.yaml') || !files.includes('dist/bin.js') || !files.includes('bin/acc.js'))
  problems.push('pack/acc.config.yaml, dist/bin.js or bin/acc.js is missing');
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
