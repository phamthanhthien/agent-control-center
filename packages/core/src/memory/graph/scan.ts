import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseJsonc } from '../../registry/scan.js';
import type { GraphEdge, GraphEntity, RepoGraph } from './types.js';

/** Notable libraries to surface as `lib` entities (frameworks + ACC-relevant stacks). */
const NOTABLE_LIBS = [
  'next',
  'react',
  'react-dom',
  'vue',
  'nuxt',
  'svelte',
  '@angular/core',
  'astro',
  'remix',
  '@remix-run/react',
  'express',
  '@nestjs/core',
  'vite',
  'graphql',
  '@apollo/client',
  '@tanstack/react-query',
  '@tanstack/query-core',
  '@shopify/hydrogen',
  '@shopify/hydrogen-react',
  'typescript',
  'turbo',
  'zod',
] as const;

const SCRIPT_KEYS = ['build', 'test', 'lint', 'dev'] as const;

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', 'target', '.next', '.turbo', '.cache', '__fixtures__']);

/** Cap top-level modules under each package src/app. */
const MODULE_CAP = 24;

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function readJson(file: string): Record<string, unknown> | null {
  const text = readText(file);
  if (text === null) return null;
  try {
    const parsed = parseJsonc(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => !name.startsWith('.') && !IGNORED_DIRS.has(name))
      .filter((name) => {
        try {
          return statSync(path.join(dir, name)).isDirectory();
        } catch {
          return false;
        }
      })
      .sort();
  } catch {
    return [];
  }
}

function expandGlobs(repo: string, globs: string[]): string[] {
  const found = new Set<string>();
  for (const glob of globs) {
    const clean = glob.replace(/^\.\//, '').replace(/\/$/, '');
    if (clean.endsWith('/*') || clean.endsWith('/**')) {
      const base = clean.replace(/\/\*+$/, '');
      for (const name of listDirs(path.join(repo, base))) {
        const rel = path.posix.join(...base.split(/[/\\]/).filter(Boolean), name);
        if (existsSync(path.join(repo, ...rel.split('/'), 'package.json'))) found.add(rel);
      }
    } else if (existsSync(path.join(repo, ...clean.split(/[/\\]/), 'package.json'))) {
      found.add(clean.split(/[/\\]/).join('/'));
    }
  }
  return [...found].sort();
}

function workspaceMeta(repo: string, pkg: Record<string, unknown> | null): { tool: string | null; globs: string[] } {
  const globs: string[] = [];
  let tool: string | null = null;
  const fromPackage = pkg?.workspaces;
  if (Array.isArray(fromPackage)) globs.push(...fromPackage.filter((item): item is string => typeof item === 'string'));
  else if (fromPackage && typeof fromPackage === 'object') {
    const packages = (fromPackage as { packages?: unknown }).packages;
    if (Array.isArray(packages)) globs.push(...packages.filter((item): item is string => typeof item === 'string'));
    if (globs.length) tool = tool ?? 'workspaces';
  }

  const pnpm = readText(path.join(repo, 'pnpm-workspace.yaml'));
  if (pnpm !== null) {
    tool = 'pnpm';
    let inPackages = false;
    for (const line of pnpm.split('\n')) {
      if (/^packages:\s*$/.test(line)) inPackages = true;
      else if (/^\S/.test(line)) inPackages = false;
      else if (inPackages) {
        const match = /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/.exec(line);
        if (match?.[1]) globs.push(match[1].trim());
      }
    }
  }
  if (existsSync(path.join(repo, 'turbo.json'))) tool = tool ? `${tool}+turborepo` : 'turborepo';
  if (globs.length === 0 && Array.isArray(fromPackage)) tool = tool ?? 'workspaces';
  return { tool, globs };
}

function pickScripts(pkg: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = pkg.scripts;
  if (!raw || typeof raw !== 'object') return out;
  for (const key of SCRIPT_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

function depMap(pkg: Record<string, unknown>): Map<string, string> {
  const map = new Map<string, string>();
  for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const section = pkg[key];
    if (!section || typeof section !== 'object') continue;
    for (const [name, version] of Object.entries(section as Record<string, unknown>)) {
      if (typeof version === 'string' && !map.has(name)) map.set(name, version);
    }
  }
  return map;
}

function readCatalog(repo: string): Map<string, string> {
  const map = new Map<string, string>();
  const text = readText(path.join(repo, 'pnpm-workspace.yaml'));
  if (text === null) return map;
  let inCatalog = false;
  for (const line of text.split('\n')) {
    if (/^catalog:\s*$/.test(line)) {
      inCatalog = true;
      continue;
    }
    if (/^\S/.test(line)) inCatalog = false;
    if (!inCatalog) continue;
    const match = /^\s+([@A-Za-z0-9/._-]+):\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/.exec(line);
    if (match?.[1] && match[2]) map.set(match[1], match[2].trim());
  }
  return map;
}

function normalizeVersion(range: string, catalog: Map<string, string>, name: string): string {
  if (range === 'catalog:' || range.startsWith('catalog:')) {
    const fromCatalog = catalog.get(name);
    if (fromCatalog) return fromCatalog.replace(/^[\^~>=<\s]+/, '').trim();
    return '';
  }
  return range
    .replace(/^workspace:/, '')
    .replace(/^[\^~>=<\s]+/, '')
    .trim();
}

function entityId(kind: string, workspace: string, name: string): string {
  return `${kind}:${workspace}:${name}`;
}

/**
 * Deterministic repo → package → module / lib graph. No LLM, no network.
 * Skips `node_modules`, `.git`, and build outputs. Designed to finish well under 2s.
 */
export function scanRepo(root: string): RepoGraph {
  const absolute = path.resolve(root);
  const workspace = path.basename(absolute);
  const entities: GraphEntity[] = [];
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();

  const addEntity = (entity: GraphEntity) => {
    if (seen.has(entity.id)) return;
    seen.add(entity.id);
    entities.push(entity);
  };

  const rootPkg = readJson(path.join(absolute, 'package.json'));
  const catalog = readCatalog(absolute);
  const mono = workspaceMeta(absolute, rootPkg);
  const packageDirs = mono.globs.length ? expandGlobs(absolute, mono.globs) : [];

  const repoId = entityId('repo', workspace, workspace);
  addEntity({
    id: repoId,
    kind: 'repo',
    name: workspace,
    workspace,
    meta: {
      root: absolute,
      monorepoTool: mono.tool,
      packageManager: typeof rootPkg?.packageManager === 'string' ? rootPkg.packageManager : null,
    },
  });

  type PkgEntry = { dir: string | null; json: Record<string, unknown>; name: string };
  const packages: PkgEntry[] = [];

  if (packageDirs.length === 0 && rootPkg) {
    const name = typeof rootPkg.name === 'string' ? rootPkg.name : workspace;
    packages.push({ dir: null, json: rootPkg, name });
  } else {
    for (const dir of packageDirs) {
      const json = readJson(path.join(absolute, ...dir.split('/'), 'package.json'));
      if (!json) continue;
      const name = typeof json.name === 'string' ? json.name : dir;
      packages.push({ dir, json, name });
    }
    if (rootPkg && typeof rootPkg.name === 'string' && !packages.some((p) => p.name === rootPkg.name)) {
      // Root workspace package is not listed as a member; still record its notable libs/scripts via meta on repo.
    }
  }

  const packageByName = new Map(packages.map((p) => [p.name, p]));

  for (const entry of packages) {
    const pkgId = entityId('pkg', workspace, entry.name);
    const scripts = pickScripts(entry.json);
    addEntity({
      id: pkgId,
      kind: 'package',
      name: entry.name,
      workspace,
      meta: {
        path: entry.dir,
        scripts,
        internal: entry.name.startsWith('@') || Boolean(entry.dir),
      },
    });
    edges.push({ src: repoId, dst: pkgId, kind: 'contains' });

    const deps = depMap(entry.json);
    for (const [depName, version] of deps) {
      const internal = packageByName.get(depName);
      if (internal) {
        const dst = entityId('pkg', workspace, internal.name);
        edges.push({ src: pkgId, dst, kind: 'depends_on' });
        continue;
      }
      if (!NOTABLE_LIBS.includes(depName as (typeof NOTABLE_LIBS)[number])) continue;
      const libId = entityId('lib', workspace, depName);
      addEntity({
        id: libId,
        kind: 'lib',
        name: depName,
        workspace,
        meta: { version: normalizeVersion(version, catalog, depName), range: version },
      });
      edges.push({ src: pkgId, dst: libId, kind: 'uses' });
    }

    // Also pull notable libs from the root package.json when this is a monorepo member scan.
    const moduleBases: string[] = [];
    if (entry.dir) {
      moduleBases.push(path.join(absolute, ...entry.dir.split('/'), 'src'), path.join(absolute, ...entry.dir.split('/'), 'app'));
    } else {
      moduleBases.push(path.join(absolute, 'src'), path.join(absolute, 'app'));
    }
    const modules: string[] = [];
    for (const base of moduleBases) {
      const baseName = path.basename(base);
      if (existsSync(base) && baseName === 'app') {
        // Treat `app` itself as a module when present (Next.js app router).
        modules.push('app');
      }
      for (const child of listDirs(base)) {
        if (!modules.includes(child)) modules.push(child);
      }
    }
    for (const mod of modules.slice(0, MODULE_CAP)) {
      const modId = entityId('mod', workspace, `${entry.name}/${mod}`);
      addEntity({
        id: modId,
        kind: 'module',
        name: mod,
        workspace,
        meta: { package: entry.name, path: entry.dir ? path.posix.join(entry.dir, 'src', mod) : path.posix.join('src', mod) },
      });
      edges.push({ src: pkgId, dst: modId, kind: 'contains' });
    }
  }

  // Root-level notable libs when monorepo root has shared tooling deps.
  if (rootPkg && packageDirs.length > 0) {
    for (const [depName, version] of depMap(rootPkg)) {
      if (!NOTABLE_LIBS.includes(depName as (typeof NOTABLE_LIBS)[number])) continue;
      const libId = entityId('lib', workspace, depName);
      addEntity({
        id: libId,
        kind: 'lib',
        name: depName,
        workspace,
        meta: { version: normalizeVersion(version, catalog, depName), range: version },
      });
      edges.push({ src: repoId, dst: libId, kind: 'uses' });
    }
    const rootScripts = pickScripts(rootPkg);
    const repo = entities.find((e) => e.id === repoId);
    if (repo) repo.meta = { ...repo.meta, scripts: rootScripts };
  }

  entities.sort((a, b) => a.id.localeCompare(b.id));
  edges.sort((a, b) => `${a.kind}:${a.src}:${a.dst}`.localeCompare(`${b.kind}:${b.src}:${b.dst}`));

  return { workspace, root: absolute, entities, edges };
}
