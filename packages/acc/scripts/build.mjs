// Builds the publishable package: one bundled ESM CLI in dist/ and the registry copy in pack/.
// Run by `pnpm build` (turbo) and by `prepack`. Third-party packages stay external; they are the package dependencies.
import { build } from 'esbuild';
import { builtinModules } from 'node:module';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const here = import.meta.dirname;
const pkgDir = path.join(here, '..');
const repo = path.join(pkgDir, '..', '..');
const pkg = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
const dist = path.join(pkgDir, 'dist');
const pack = path.join(pkgDir, 'pack');

/** Native or large packages the bundle must keep external (see docs/plan-packaging.md). */
const external = [...Object.keys(pkg.dependencies), 'sqlite-vec-*'];

rmSync(dist, { recursive: true, force: true });
rmSync(pack, { recursive: true, force: true });

const common = {
  bundle: true,
  format: 'esm',
  platform: 'node',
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

// The registry that ships with the package. It is copied here, not committed a second time.
mkdirSync(pack, { recursive: true });
copyFileSync(path.join(repo, 'acc.config.yaml'), path.join(pack, 'acc.config.yaml'));
cpSync(path.join(repo, 'registry'), path.join(pack, 'registry'), {
  recursive: true,
  filter: (source) => path.basename(source) !== '.DS_Store',
});

// Sources of the hook shim: `bundleHook()` concatenates them at run time, so they ship next to the bundle.
const hotFrom = path.join(repo, 'packages/hooks-runtime/src/hot');
const hotTo = path.join(pack, 'hot');
mkdirSync(hotTo, { recursive: true });
for (const name of readdirSync(hotFrom)) {
  if (name.endsWith('.ts') && !name.endsWith('.test.ts')) copyFileSync(path.join(hotFrom, name), path.join(hotTo, name));
}

process.stdout.write(`built ${path.relative(repo, dist)} and ${path.relative(repo, pack)}\n`);
