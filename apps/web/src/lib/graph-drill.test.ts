import { describe, expect, it } from 'vitest';
import type { GraphMap, GraphNode } from '@acc/db';
import { buildModel, shortRepoNames, visibleGraph } from './graph-drill';

const ent = (id: string, kind: string, label: string, workspace: string): GraphNode => ({ id, kind, label, workspace, memories: 0 });
const mem = (n: number, workspace: string | null): GraphNode => ({
  id: `memory:m${n}`,
  kind: 'memory',
  label: `memory ${n}`,
  workspace,
  memories: 0,
  memory: { id: `m${n}`, type: 'fact', status: 'active', count: 1, scope: 'repo' },
});

const map: GraphMap = {
  nodes: [
    ent('r1', 'repo', 'example-repo', 'example-repo'),
    ent('r2', 'repo', 'example-repo', 'example-repo'),
    ent('r3', 'repo', 'example-repo', 'example-repo'),
    ent('p1', 'package', 'app', 'example-repo'),
    ent('p2', 'package', 'app', 'example-repo'),
    ent('m1', 'module', 'components', 'example-repo'),
    ent('m2', 'module', 'components', 'example-repo'),
    ent('l1', 'lib', 'react', 'example-repo'),
    ent('l2', 'lib', 'react', 'example-repo'),
    ent('l3', 'lib', 'zod', 'example-repo'),
    mem(1, 'example-repo'),
    mem(2, 'example-repo'),
    mem(3, 'example-repo'),
    mem(4, null),
  ],
  links: [
    { src: 'r1', dst: 'p1', kind: 'contains' },
    { src: 'r2', dst: 'p2', kind: 'contains' },
    { src: 'p1', dst: 'm1', kind: 'contains' },
    { src: 'p1', dst: 'm2', kind: 'contains' },
    { src: 'l1', dst: 'l2', kind: 'shares_lib' },
    { src: 'memory:m1', dst: 'm1', kind: 'mentions' },
    { src: 'memory:m1', dst: 'm2', kind: 'mentions' },
    { src: 'memory:m2', dst: 'p1', kind: 'mentions' },
  ],
  omitted: 0,
};
const none = new Set<string>();
const ids = (view: ReturnType<typeof visibleGraph>) => view.nodes.map((node) => node.id).sort();

describe('shortRepoNames', () => {
  it('drops leading words several repos share and keeps names distinct', () => {
    const names = shortRepoNames(['example-repo', 'example-repo', 'example-repo', 'agent-control-center']);
    expect(names.get('example-repo')).toBe('d2c');
    expect(names.get('example-repo')).toBe('app-global');
    expect(names.get('example-repo')).toBe('seller-app');
    expect(names.get('agent-control-center')).toBe('agent-control-center');
  });
});

describe('visibleGraph', () => {
  const model = buildModel(map);

  it('starts with repos, shared libraries and the unattached memories only', () => {
    const view = visibleGraph(model, { expanded: none, q: '', hiddenKinds: none });
    expect(ids(view)).toEqual(['lib:react', 'other:', 'r1', 'r2', 'r3']);
    // `zod` is used by one repo only: not drawn.
    expect(view.links.map((link) => `${link.src}>${link.dst}`).sort()).toEqual(['r1>lib:react', 'r2>lib:react']);
    expect(model.privateLibs.get('example-repo')).toEqual(['zod']);
  });

  it('opens a repo to its packages and an Other node with the memories that name no module', () => {
    const view = visibleGraph(model, { expanded: new Set(['r1']), q: '', hiddenKinds: none });
    expect(ids(view)).toEqual(['lib:react', 'other:', 'other:r1', 'p1', 'r1', 'r2', 'r3']);
    expect(view.nodes.find((node) => node.id === 'other:r1')).toMatchObject({ label: 'Other (2)', memories: 2, expandable: true });
  });

  it('opens a package to its modules and a module to its memories, and labels repeated names with the repo', () => {
    const view = visibleGraph(model, { expanded: new Set(['r1', 'p1', 'm1']), q: '', hiddenKinds: none });
    const labels = Object.fromEntries(view.nodes.map((node) => [node.id, node.label]));
    expect(labels.p1).toBe('d2c/app');
    expect(labels.m1).toBe('d2c/app/components');
    expect(labels.m2).toBe('d2c/app/components');
    expect(ids(view)).toContain('memory:m1');
    expect(view.links).toContainEqual({ src: 'm1', dst: 'memory:m1', kind: 'contains' });
  });

  it('groups a memory under one module and draws a second mention when both ends show', () => {
    const view = visibleGraph(model, { expanded: new Set(['r1', 'p1', 'm1', 'm2']), q: '', hiddenKinds: none });
    expect(view.links).toContainEqual({ src: 'memory:m1', dst: 'm2', kind: 'mentions' });
  });

  it('searches the whole tree and shows only the path to a match', () => {
    const view = visibleGraph(model, { expanded: none, q: 'components', hiddenKinds: none });
    expect(ids(view)).toEqual(['m1', 'm2', 'p1', 'r1']);
    const lib = visibleGraph(model, { expanded: none, q: 'react', hiddenKinds: none });
    expect(ids(lib)).toEqual(['lib:react', 'r1', 'r2']);
  });

  it('hides a node kind, and Other with the memories', () => {
    const view = visibleGraph(model, { expanded: new Set(['r1']), q: '', hiddenKinds: new Set(['memory', 'lib']) });
    expect(ids(view)).toEqual(['p1', 'r1', 'r2', 'r3']);
  });
});

describe('package dependencies', () => {
  const deps: GraphMap = {
    nodes: [
      ent('r1', 'repo', 'one', 'one'),
      ent('r2', 'repo', 'two', 'two'),
      ent('web', 'package', 'web', 'one'),
      ent('core', 'package', 'core', 'one'),
      ent('db', 'package', 'db', 'one'),
      ent('other', 'package', 'other', 'two'),
    ],
    links: [
      { src: 'r1', dst: 'web', kind: 'contains' },
      { src: 'r1', dst: 'core', kind: 'contains' },
      { src: 'r1', dst: 'db', kind: 'contains' },
      { src: 'r2', dst: 'other', kind: 'contains' },
      { src: 'web', dst: 'core', kind: 'depends_on' },
      { src: 'web', dst: 'core', kind: 'depends_on' },
      { src: 'core', dst: 'db', kind: 'depends_on' },
      { src: 'web', dst: 'react-not-a-package', kind: 'depends_on' },
    ],
    omitted: 0,
  };
  const model = buildModel(deps);
  const edges = (view: ReturnType<typeof visibleGraph>) =>
    view.links
      .filter((link) => link.kind === 'depends_on')
      .map((link) => `${link.src}>${link.dst}`)
      .sort();

  it('draws no dependency link by default', () => {
    const view = visibleGraph(model, { expanded: new Set(['r1']), q: '', hiddenKinds: none });
    expect(edges(view)).toEqual([]);
    expect(ids(view)).toEqual(['core', 'db', 'r1', 'r2', 'web']);
  });

  it('draws each dependency once when asked, and only between visible packages', () => {
    const open = visibleGraph(model, { expanded: new Set(['r1']), q: '', hiddenKinds: none, packageDeps: true });
    expect(edges(open)).toEqual(['core>db', 'web>core']);
    const closed = visibleGraph(model, { expanded: none, q: '', hiddenKinds: none, packageDeps: true });
    expect(edges(closed)).toEqual([]);
    expect(closed.nodes).toHaveLength(2);
  });

  it('keeps the node set the same with the option on', () => {
    const off = visibleGraph(model, { expanded: new Set(['r1']), q: '', hiddenKinds: none });
    const on = visibleGraph(model, { expanded: new Set(['r1']), q: '', hiddenKinds: none, packageDeps: true });
    expect(ids(on)).toEqual(ids(off));
  });
});
