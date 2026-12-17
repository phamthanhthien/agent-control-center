import type { GraphMap, GraphNode } from '@/services/api/types';

/*
 * Drill-down view of the memory graph. The stored map is large (repos, packages, modules, libraries, every memory), so the
 * picture starts with repos and shared libraries only. Clicking a repo opens its packages, a package its modules, a module its
 * memories. Memories that name no module sit in one "Other (n)" node of their repo. Pure functions, no React.
 */

export type DrillKind = 'repo' | 'package' | 'module' | 'lib' | 'service' | 'memory' | 'other';

export interface DrillNode {
  id: string;
  kind: DrillKind;
  label: string;
  workspace: string | null;
  /** Memories at or below this node. */
  memories: number;
  /** Children this node can open. */
  children: number;
  expandable: boolean;
  expanded: boolean;
  parent: string | null;
  /** The stored node (entities and memories); synthetic nodes have none. */
  source?: GraphNode;
}

export interface DrillLink {
  src: string;
  dst: string;
  kind: 'contains' | 'uses' | 'mentions' | 'depends_on';
}

export interface DrillModel {
  nodes: Map<string, DrillNode & { childIds: string[]; owners: string[] }>;
  roots: string[];
  /** Libraries of a repo that no other repo shares: not drawn, listed in the side panel. */
  privateLibs: Map<string, string[]>;
  /** Links outside the tree, drawn when both ends are visible: repo to shared library, memory to a second module. */
  extraLinks: DrillLink[];
  /** Package to package `depends_on` links inside a repo: drawn only when asked for and both packages are visible. */
  dependsLinks: DrillLink[];
}

/**
 * Short repo names that stay distinct: leading words shared by several repos are dropped
 * (`acme-shop-web`, `acme-shop-web-global`, `acme-admin-portal` become `web`, `web-global`, `admin-portal`).
 */
export function shortRepoNames(ids: string[]): Map<string, string> {
  const tokens = new Map(ids.map((id) => [id, id.split('-')]));
  for (let changed = true; changed;) {
    changed = false;
    const groups = new Map<string, string[]>();
    for (const [id, list] of tokens) if (list.length > 1) (groups.get(list[0]!) ?? groups.set(list[0]!, []).get(list[0]!)!).push(id);
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      for (const id of members) tokens.set(id, tokens.get(id)!.slice(1));
      changed = true;
    }
  }
  return new Map([...tokens].map(([id, list]) => [id, list.join('-')]));
}

const plural = (n: number): string => String(n);

/** The whole tree, built once per map. */
export function buildModel(map: GraphMap): DrillModel {
  const nodes: DrillModel['nodes'] = new Map();
  const add = (node: Omit<DrillNode, 'children' | 'expandable' | 'expanded' | 'memories'> & { memories?: number }, owners: string[] = []) => {
    nodes.set(node.id, { memories: 0, ...node, children: 0, expandable: false, expanded: false, childIds: [], owners });
  };
  const entities = map.nodes.filter((node) => node.kind !== 'memory');
  const byId = new Map(entities.map((node) => [node.id, node]));
  const contains = map.links.filter((link) => link.kind === 'contains');
  const parentOf = new Map(contains.map((link) => [link.dst, link.src]));
  const repoByWorkspace = new Map(entities.filter((node) => node.kind === 'repo').map((node) => [node.workspace ?? '', node.id]));

  const shared = new Set<string>();
  for (const link of map.links) {
    if (link.kind !== 'shares_lib') continue;
    shared.add(link.src);
    shared.add(link.dst);
  }
  const short = shortRepoNames([...repoByWorkspace.keys()].filter(Boolean));
  const dup = new Map<string, number>();
  for (const node of entities) if (node.kind === 'package' || node.kind === 'module') dup.set(node.label, (dup.get(node.label) ?? 0) + 1);

  const privateLibs = new Map<string, string[]>();
  const sharedLibs = new Map<string, string[]>();
  for (const node of entities) {
    if (node.kind === 'repo') add({ id: node.id, kind: 'repo', label: node.label, workspace: node.workspace, parent: null, source: node });
    else if (node.kind === 'package' || node.kind === 'module' || node.kind === 'service') {
      add({
        id: node.id,
        kind: node.kind,
        label: node.label,
        workspace: node.workspace,
        parent: parentOf.get(node.id) ?? repoByWorkspace.get(node.workspace ?? '') ?? null,
        source: node,
      });
    } else if (node.kind === 'lib') {
      if (shared.has(node.id)) (sharedLibs.get(node.label) ?? sharedLibs.set(node.label, []).get(node.label)!).push(node.id);
      else (privateLibs.get(node.workspace ?? '') ?? privateLibs.set(node.workspace ?? '', []).get(node.workspace ?? '')!).push(node.label);
    }
  }
  const roots: string[] = [...nodes.values()].filter((node) => node.kind === 'repo').map((node) => node.id);
  const uses: DrillLink[] = [];
  for (const [name, members] of sharedLibs) {
    const id = `lib:${name}`;
    const owners = [...new Set(members.map((member) => repoByWorkspace.get(byId.get(member)?.workspace ?? '')).filter((x): x is string => Boolean(x)))];
    add({ id, kind: 'lib', label: name, workspace: null, parent: null, source: byId.get(members[0]!) }, owners);
    roots.push(id);
    for (const owner of owners) uses.push({ src: owner, dst: id, kind: 'uses' });
  }

  // Names that repeat get the repo (and, when still not unique, the package) in front.
  const labelled = new Map<string, number>();
  for (const node of nodes.values()) {
    if (node.kind !== 'package' && node.kind !== 'module') continue;
    if ((dup.get(node.label) ?? 0) > 1) node.label = `${short.get(node.workspace ?? '') ?? node.workspace}/${node.label}`;
    labelled.set(node.label, (labelled.get(node.label) ?? 0) + 1);
  }
  for (const node of nodes.values()) {
    if (node.kind === 'module' && (labelled.get(node.label) ?? 0) > 1 && node.parent) {
      const parent = nodes.get(node.parent);
      if (parent) node.label = node.label.replace('/', `/${parent.label.split('/').pop()}/`);
    }
  }

  // Memories: under the first module they name, else in the "Other" node of their repo.
  const mentions = new Map<string, string[]>();
  for (const link of map.links) if (link.kind === 'mentions') (mentions.get(link.src) ?? mentions.set(link.src, []).get(link.src)!).push(link.dst);
  const extraMentions: DrillLink[] = [];
  const otherCount = new Map<string, number>();
  for (const memory of map.nodes) {
    if (memory.kind !== 'memory') continue;
    const named = (mentions.get(memory.id) ?? []).filter((id) => nodes.get(id)?.kind === 'module').sort();
    let parent: string;
    if (named.length > 0) {
      parent = named[0]!;
      for (const extra of named.slice(1)) extraMentions.push({ src: memory.id, dst: extra, kind: 'mentions' });
    } else {
      const repo = repoByWorkspace.get(memory.workspace ?? '') ?? null;
      parent = `other:${repo ?? ''}`;
      otherCount.set(parent, (otherCount.get(parent) ?? 0) + 1);
      if (!nodes.has(parent)) {
        add({ id: parent, kind: 'other', label: 'Other', workspace: memory.workspace, parent: repo }, []);
        if (!repo) roots.push(parent);
      }
    }
    add({ id: memory.id, kind: 'memory', label: memory.label, workspace: memory.workspace, parent, source: memory });
  }
  for (const node of nodes.values()) if (node.parent) nodes.get(node.parent)?.childIds.push(node.id);
  // Counts bottom-up.
  const count = (id: string): number => {
    const node = nodes.get(id)!;
    node.memories = node.kind === 'memory' ? 1 : node.childIds.reduce((sum, child) => sum + count(child), 0);
    node.children = node.childIds.length;
    node.expandable = node.children > 0;
    return node.memories;
  };
  for (const id of [...nodes.keys()]) if (!nodes.get(id)!.parent) count(id);
  for (const [id, n] of otherCount) {
    const node = nodes.get(id);
    if (node) node.label = `Other (${plural(n)})`;
  }
  const dependsLinks: DrillLink[] = [];
  const seenDeps = new Set<string>();
  for (const link of map.links) {
    if (link.kind !== 'depends_on' || link.src === link.dst) continue;
    if (nodes.get(link.src)?.kind !== 'package' || nodes.get(link.dst)?.kind !== 'package') continue;
    const key = `${link.src}>${link.dst}`;
    if (seenDeps.has(key)) continue;
    seenDeps.add(key);
    dependsLinks.push({ src: link.src, dst: link.dst, kind: 'depends_on' });
  }
  return { nodes, roots, privateLibs, extraLinks: [...extraMentions, ...uses], dependsLinks };
}

export interface DrillOptions {
  expanded: ReadonlySet<string>;
  q: string;
  hiddenKinds: ReadonlySet<string>;
  /** Draw `depends_on` links between the package nodes that are visible. Off by default. */
  packageDeps?: boolean;
}

export interface DrillView {
  nodes: DrillNode[];
  links: DrillLink[];
}

const HIDES: Record<string, string> = { other: 'memory' };

function ancestors(model: DrillModel, id: string): string[] {
  const out: string[] = [];
  for (let at = model.nodes.get(id)?.parent; at; at = model.nodes.get(at)?.parent) out.push(at);
  return out;
}

/** What to draw now: the roots, plus the children of every expanded node. A search shows the matches and the path to them. */
export function visibleGraph(model: DrillModel, options: DrillOptions): DrillView {
  const needle = options.q.trim().toLowerCase();
  const hidden = (node: DrillNode): boolean => node.kind !== 'repo' && options.hiddenKinds.has(HIDES[node.kind] ?? node.kind);
  const expanded = new Set(options.expanded);
  let only: Set<string> | null = null;
  if (needle) {
    only = new Set();
    for (const node of model.nodes.values()) {
      if (hidden(node) || node.kind === 'other') continue;
      if (!node.label.toLowerCase().includes(needle) && !(node.workspace ?? '').toLowerCase().includes(needle)) continue;
      only.add(node.id);
      for (const up of ancestors(model, node.id)) {
        only.add(up);
        expanded.add(up);
      }
      if (node.kind === 'lib') for (const owner of node.owners) only.add(owner);
    }
  }
  const out: DrillNode[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    const node = model.nodes.get(id);
    if (!node || seen.has(id) || hidden(node)) return;
    if (only && !only.has(id)) return;
    seen.add(id);
    const open = expanded.has(id) && node.expandable;
    out.push({
      id: node.id,
      kind: node.kind,
      label: node.label,
      workspace: node.workspace,
      memories: node.memories,
      children: node.children,
      expandable: node.expandable,
      expanded: open,
      parent: node.parent,
      source: node.source,
    });
    if (open) for (const child of node.childIds) visit(child);
  };
  for (const root of model.roots) visit(root);
  const links: DrillLink[] = [];
  for (const node of out) if (node.parent && seen.has(node.parent)) links.push({ src: node.parent, dst: node.id, kind: 'contains' });
  for (const link of model.extraLinks) if (seen.has(link.src) && seen.has(link.dst)) links.push(link);
  if (options.packageDeps) for (const link of model.dependsLinks) if (seen.has(link.src) && seen.has(link.dst)) links.push(link);
  return { nodes: out, links };
}

/** Memories at or below a node, in the order they were stored (most used first), up to `limit`. */
export function memoriesUnder(model: DrillModel, id: string, limit = 12): DrillNode[] {
  const out: DrillNode[] = [];
  const walk = (at: string): void => {
    const node = model.nodes.get(at);
    if (!node || out.length >= limit) return;
    if (node.kind === 'memory') out.push(node);
    for (const child of node.childIds) walk(child);
  };
  walk(id);
  return out;
}
