import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const roots = ['apps', 'packages', path.join('packages', 'adapters')];

function packagesIn(dir) {
  const full = path.join(root, dir);
  return readdirSync(full)
    .map((name) => path.join(full, name))
    .filter((entry) => statSync(entry).isDirectory() && existsPackage(entry));
}

function existsPackage(dir) {
  try {
    statSync(path.join(dir, 'package.json'));
    return true;
  } catch {
    return false;
  }
}

const graph = new Map();
for (const dir of roots.flatMap(packagesIn)) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const deps = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies };
  graph.set(
    manifest.name,
    Object.entries(deps)
      .filter(([, version]) => typeof version === 'string' && version.startsWith('workspace:'))
      .map(([name]) => name)
  );
}

const visiting = new Set();
const visited = new Set();
const stack = [];

function walk(name) {
  if (visited.has(name)) return;
  if (visiting.has(name)) {
    const cycle = [...stack.slice(stack.indexOf(name)), name];
    process.stderr.write(`Cyclic workspace dependency: ${cycle.join(' -> ')}\n`);
    process.exitCode = 1;
    return;
  }
  visiting.add(name);
  stack.push(name);
  for (const next of graph.get(name) ?? []) {
    if (graph.has(next)) walk(next);
  }
  stack.pop();
  visiting.delete(name);
  visited.add(name);
}

for (const name of graph.keys()) walk(name);
if (process.exitCode) process.exit(process.exitCode);
process.stdout.write(`ok ${graph.size} workspace packages\n`);
