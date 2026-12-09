import { afterAll, describe, expect, it } from 'vitest';
import { materializeFixtures } from './__fixtures__/materialize.js';
import { buildProfile, linkRepos, matchEntities, renderProfile, scanRepo } from './index.js';

// Fixtures are copied to a temp dir with real package.json names before scanning.
const fixtures = materializeFixtures(['pnpm-workspace', 'nextjs-app', 'turborepo', 'windows-style']);
afterAll(() => fixtures.cleanup());

describe('scanRepo', () => {
  it('scans a pnpm workspace with packages, modules, and internal deps', () => {
    const graph = scanRepo(fixtures.dir('pnpm-workspace'));
    const kinds = Object.fromEntries(graph.entities.map((e) => [e.id, e]));

    expect(graph.entities.some((e) => e.kind === 'repo')).toBe(true);
    expect(
      graph.entities
        .filter((e) => e.kind === 'package')
        .map((e) => e.name)
        .sort()
    ).toEqual(['@fixture/a', '@fixture/b', '@fixture/c']);
    expect(graph.entities.some((e) => e.kind === 'module' && e.name === 'utils')).toBe(true);
    expect(graph.entities.some((e) => e.kind === 'lib' && e.name === 'react')).toBe(true);

    const depends = graph.edges.filter((e) => e.kind === 'depends_on');
    expect(depends.some((e) => kinds[e.src]?.name === '@fixture/a' && kinds[e.dst]?.name === '@fixture/b')).toBe(true);
    expect(depends.some((e) => kinds[e.src]?.name === '@fixture/b' && kinds[e.dst]?.name === '@fixture/c')).toBe(true);

    const pkgA = graph.entities.find((e) => e.name === '@fixture/a');
    expect(pkgA?.meta?.scripts).toMatchObject({ build: 'tsc', test: 'vitest run', lint: 'eslint .', dev: 'tsx watch src/index.ts' });
  });

  it('scans a Next.js app and records notable libs with versions', () => {
    const graph = scanRepo(fixtures.dir('nextjs-app'));
    const libs = graph.entities.filter((e) => e.kind === 'lib');
    const byName = Object.fromEntries(libs.map((l) => [l.name, l]));

    expect(byName.next?.meta?.version).toBe('15.1.0');
    expect(byName['@apollo/client']?.meta?.version).toMatch(/^3\./);
    expect(byName['@tanstack/react-query']?.meta?.version).toMatch(/^5\./);
    expect(byName.graphql).toBeDefined();
    expect(graph.entities.some((e) => e.kind === 'module' && (e.name === 'components' || e.name === 'app'))).toBe(true);
  });

  it('scans a Turborepo layout and Hydrogen as a notable lib', () => {
    const graph = scanRepo(fixtures.dir('turborepo'));
    expect(
      graph.entities
        .filter((e) => e.kind === 'package')
        .map((e) => e.name)
        .sort()
    ).toEqual(['@fixture/config', '@fixture/ui', '@fixture/web']);
    expect(graph.entities.some((e) => e.kind === 'lib' && e.name === '@shopify/hydrogen-react')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'depends_on')).toBe(true);
    const repo = graph.entities.find((e) => e.kind === 'repo');
    expect(repo?.meta?.monorepoTool).toMatch(/turbo|workspaces/i);
  });

  it('skips node_modules and finishes quickly', () => {
    const start = performance.now();
    const graph = scanRepo(fixtures.dir('pnpm-workspace'));
    expect(performance.now() - start).toBeLessThan(2000);
    expect(graph.entities.every((e) => !e.name.includes('node_modules'))).toBe(true);
  });
});

describe('linkRepos', () => {
  it('emits shares_package and shares_lib across repos', () => {
    const a = scanRepo(fixtures.dir('pnpm-workspace'));
    const b = scanRepo(fixtures.dir('turborepo'));
    // Inject a shared scoped package name into both graphs for the cross-repo case.
    a.entities.push({
      id: 'pkg:pnpm:@shared/design',
      kind: 'package',
      name: '@shared/design',
      workspace: a.workspace,
      meta: { internal: true },
    });
    b.entities.push({
      id: 'pkg:turbo:@shared/design',
      kind: 'package',
      name: '@shared/design',
      workspace: b.workspace,
      meta: { internal: true },
    });

    const edges = linkRepos([a, b]);
    expect(edges.some((e) => e.kind === 'shares_package')).toBe(true);
    expect(edges.some((e) => e.kind === 'shares_lib' && e.src.includes('react'))).toBe(true);
  });
});

describe('buildProfile / renderProfile', () => {
  it('builds a profile and renders ≤ 500 UTF-8 bytes', () => {
    const graph = scanRepo(fixtures.dir('turborepo'));
    const other = scanRepo(fixtures.dir('nextjs-app'));
    const cross = linkRepos([graph, other]);
    expect(cross.some((e) => e.kind === 'shares_lib')).toBe(true);
    const auto = buildProfile(graph, { relatedRepos: [other.workspace] });
    expect(auto.stack.length).toBeGreaterThan(0);
    expect(auto.scripts.build || auto.scripts.test || auto.scripts.lint).toBeTruthy();

    const longConventions = Array.from(
      { length: 20 },
      (_, i) => `Convention number ${i}: always use path utilities and avoid POSIX-only assumptions in scanners.`
    );
    const text = renderProfile(auto, longConventions);
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(500);
    expect(text.length).toBeGreaterThan(0);
    // Deterministic
    expect(renderProfile(auto, longConventions)).toBe(text);
  });
});

describe('matchEntities', () => {
  it('matches package, module, lib, and path-suffix mentions', () => {
    const graph = scanRepo(fixtures.dir('pnpm-workspace'));
    const ids = matchEntities('Fixed hydration in @fixture/a utils helpers using react', graph);
    const names = ids.map((id) => graph.entities.find((e) => e.id === id)?.name);
    expect(names).toEqual(expect.arrayContaining(['@fixture/a', 'utils', 'react']));
  });

  it('matches Windows-style path separators against posix entity paths', () => {
    const graph = scanRepo(fixtures.dir('windows-style'));
    const fileish = graph.entities.find((e) => e.kind === 'module' && e.name === 'features');
    expect(fileish).toBeDefined();
    const winMention = 'bug in packages\\app\\src\\features\\Checkout.tsx';
    const ids = matchEntities(winMention, graph);
    expect(ids).toContain(fileish!.id);
    expect(ids.some((id) => graph.entities.find((e) => e.id === id)?.name === '@fixture/win-app')).toBe(true);
  });
});
