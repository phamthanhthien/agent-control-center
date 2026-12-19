// Builds the publishable package: one bundled ESM CLI in dist/ and the registry copy in pack/.
// Run by `pnpm build` (turbo) and by `prepack`. Third-party packages stay external; they are the package dependencies.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { builtinModules } from 'node:module';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const here = import.meta.dirname;
const pkgDir = path.join(here, '..');
const repo = path.join(pkgDir, '..', '..');
const pkg = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
const dist = path.join(pkgDir, 'dist');
const pack = path.join(pkgDir, 'pack');
const dashboard = path.join(pkgDir, 'dashboard');
const docs = path.join(pkgDir, 'docs');
const spa = path.join(repo, 'apps', 'dashboard', 'dist');
// `--web` (used by prepack) builds the dashboard first and fails when it is missing; a plain build copies it when present.
const withWeb = process.argv.includes('--web');

/** Native or large packages the bundle must keep external. */
const external = [...Object.keys(pkg.dependencies), 'sqlite-vec-*'];

rmSync(dist, { recursive: true, force: true });
rmSync(pack, { recursive: true, force: true });
rmSync(dashboard, { recursive: true, force: true });
rmSync(docs, { recursive: true, force: true });

const common = {
  bundle: true,
  format: 'esm',
  platform: 'node',
  // jsonc-parser's UMD entry uses dynamic relative requires that cannot run in the ESM bundle.
  mainFields: ['module', 'main'],
  target: 'node22',
  // Workspace packages export their TypeScript sources under the "source" condition, so a stale dist/ never ends up here.
  conditions: ['source'],
  external,
  outdir: dist,
  metafile: true,
  logLevel: 'warning',
};

const main = await build({
  ...common,
  entryPoints: { index: path.join(repo, 'packages/cli/src/index.ts'), bin: path.join(repo, 'packages/cli/src/bin.ts') },
  splitting: true,
});
// The re-sync hook script runs by itself, so it is not part of the shared chunks.
const resync = await build({ ...common, entryPoints: { resync: path.join(repo, 'packages/hooks-runtime/src/resync.ts') } });

// Every import left in the output must be a Node builtin or a declared dependency.
const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
const declared = new Set(Object.keys(pkg.dependencies));
const missing = new Set();
for (const result of [main, resync]) {
  for (const output of Object.values(result.metafile.outputs)) {
    for (const item of output.imports) {
      if (!item.external || builtins.has(item.path) || item.path.startsWith('node:')) continue;
      const name = item.path.startsWith('@') ? item.path.split('/').slice(0, 2).join('/') : item.path.split('/')[0];
      if (!declared.has(name) && !name.startsWith('sqlite-vec-')) missing.add(name);
    }
  }
}
if (missing.size > 0) {
  process.stderr.write(`dist imports packages that are not in "dependencies": ${[...missing].join(', ')}\n`);
  process.exit(1);
}

// The hook shim, built by @acc/hooks-runtime (`pnpm build`), is copied next to the bundle.
const shim = path.join(repo, 'packages/hooks-runtime/dist/acc-hook.mjs');
if (!existsSync(shim)) {
  process.stderr.write(`${shim} is missing. Run pnpm build from the repository root first.\n`);
  process.exit(1);
}
copyFileSync(shim, path.join(dist, 'acc-hook.mjs'));

// The MIT licence of the repository ships with the package (copied here, not committed a second time).
copyFileSync(path.join(repo, 'LICENSE'), path.join(import.meta.dirname, '..', 'LICENSE'));

// The registry that ships with the package. It is copied here, not committed a second time.
mkdirSync(pack, { recursive: true });
copyFileSync(path.join(repo, 'acc.config.yaml'), path.join(pack, 'acc.config.yaml'));
// Project rules now live in <ACC_HOME>/project/<workspace>/. The old registry/project/ folder is still skipped here so
// leftovers in a clone never ship. scripts/check-pack.mjs fails if a project-rules folder is in the tarball.
const projectRules = path.join(repo, 'registry', 'project');
cpSync(path.join(repo, 'registry'), path.join(pack, 'registry'), {
  recursive: true,
  filter: (source) => path.basename(source) !== '.DS_Store' && source !== projectRules && !source.startsWith(`${projectRules}${path.sep}`),
});

// The Docs pages of the dashboard (markdown, both languages). The server finds them next to dist/ in an installed package.
const docsFrom = path.join(repo, 'docs', 'features');
if (!existsSync(path.join(docsFrom, 'vi'))) {
  process.stderr.write(`${docsFrom}/vi is missing\n`);
  process.exit(1);
}
cpSync(docsFrom, path.join(docs, 'features'), {
  recursive: true,
  filter: (source) => !statSync(source).isFile() || source.endsWith('.md'),
});

// Sources of the hook shim: `bundleHook()` concatenates them at run time, so they ship next to the bundle.
const hotFrom = path.join(repo, 'packages/hooks-runtime/src/hot');
const hotTo = path.join(pack, 'hot');
mkdirSync(hotTo, { recursive: true });
for (const name of readdirSync(hotFrom)) {
  if (name.endsWith('.ts') && !name.endsWith('.test.ts')) copyFileSync(path.join(hotFrom, name), path.join(hotTo, name));
}

// The dashboard: the built Vite SPA of apps/dashboard (plain static files, served by `acc dashboard`).
// `--web` (prepack) builds the SPA first and fails when it is missing.
if (withWeb) {
  const built = spawnSync('pnpm', ['--filter', '@acc/dashboard', 'build'], { cwd: repo, stdio: 'inherit', shell: process.platform === 'win32' });
  if (built.status !== 0) process.exit(built.status ?? 1);
}
if (existsSync(path.join(spa, 'index.html'))) {
  // Source maps are not read at run time and the pack check rejects them.
  cpSync(spa, dashboard, { recursive: true, filter: (source) => !source.endsWith('.map') });
} else if (withWeb) {
  process.stderr.write(`${path.join(spa, 'index.html')} is missing after the dashboard build\n`);
  process.exit(1);
} else {
  // stderr: `npm pack --json` must keep a clean stdout for pack-install-check.mjs
  process.stderr.write('dashboard skipped: no apps/dashboard/dist (run `pnpm --filter @ptthien/acc pack` to build it)\n');
}
process.stderr.write(`built ${path.relative(repo, dist)} and ${path.relative(repo, pack)}\n`);
