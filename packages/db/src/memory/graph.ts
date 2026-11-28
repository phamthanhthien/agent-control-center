import { existsSync } from 'node:fs';
import { buildProfile, linkRepos, renderProfile, scanRepo, type GraphEdge, type ProjectProfileAuto, type RepoGraph } from '@acc/core';
import type { AccDatabase } from '../client.js';
import { plainRows } from '../plain.js';
import { inTransaction, linkMemoryEntities, reindexMemory } from './store.js';

export interface StoredProfile {
  workspace: string;
  auto: ProjectProfileAuto;
  /** Auto summary, at most 500 bytes. */
  summary: string;
  /** Written by hand; wins over `summary` when set. */
  manualSummary: string | null;
  updatedAt: string;
}

export interface GraphScanResult {
  workspaces: string[];
  skipped: { workspace: string; reason: string }[];
  entities: number;
  edges: number;
  links: number;
  profiles: number;
}

interface Scanned {
  id: string;
  graph: RepoGraph;
}

const PROFILE_CONVENTIONS = 5;

function conventionsOf(db: AccDatabase, workspace: string): string[] {
  return (
    db.$sqlite
      .prepare(
        `SELECT text FROM memories WHERE type = 'convention' AND status = 'active' AND (origin_workspace = ? OR scope = 'global')
          ORDER BY pinned DESC, (origin_workspace = ?) DESC, count DESC, confidence DESC LIMIT ?`
      )
      .all(workspace, workspace, PROFILE_CONVENTIONS) as { text: string }[]
  ).map((row) => row.text);
}

/**
 * Scan the registered repos (code only, no LLM) and store the result: entities, edges (including edges between repos),
 * and one project profile per repo. Stored memories are linked to the entities their text names. Safe to run again: the
 * entities of the scanned repos are replaced, links to entities that no longer exist are dropped, a hand-written profile
 * summary is kept.
 */
export function scanAndStoreGraph(db: AccDatabase, options: { workspaces?: string[]; now?: number } = {}): GraphScanResult {
  const now = new Date(options.now ?? Date.now()).toISOString();
  const registered = db.$sqlite.prepare('SELECT id, path FROM workspaces ORDER BY id').all() as { id: string; path: string }[];
  const result: GraphScanResult = { workspaces: [], skipped: [], entities: 0, edges: 0, links: 0, profiles: 0 };
  const scanned: Scanned[] = [];
  for (const row of registered) {
    if (!existsSync(row.path)) {
      result.skipped.push({ workspace: row.id, reason: 'folder not found' });
      continue;
    }
    try {
      scanned.push({ id: row.id, graph: scanRepo(row.path) });
    } catch (error) {
      result.skipped.push({ workspace: row.id, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  const selected = new Set(options.workspaces?.length ? options.workspaces : scanned.map((item) => item.id));
  const cross = linkRepos(scanned.map((item) => item.graph));
  const owner = new Map<string, string>();
  for (const item of scanned) for (const entity of item.graph.entities) owner.set(entity.id, item.id);

  inTransaction(db, () => {
    const sqlite = db.$sqlite;
    // Start from a clean slate for the scanned repos: entities, the edges that touch them, and links to vanished entities.
    sqlite.exec('DELETE FROM memory_edges');
    const insertEntity = sqlite.prepare(
      'INSERT INTO memory_entities (id, kind, name, workspace, meta_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, name = excluded.name, workspace = excluded.workspace, meta_json = excluded.meta_json'
    );
    const keep = new Set<string>();
    for (const item of scanned) {
      for (const entity of item.graph.entities) {
        keep.add(entity.id);
        insertEntity.run(entity.id, entity.kind, entity.name, item.id, entity.meta ? JSON.stringify(entity.meta) : null);
        result.entities += 1;
      }
    }
    const scannedIds = scanned.map((item) => item.id);
    if (scannedIds.length) {
      const stale = (
        sqlite.prepare(`SELECT id FROM memory_entities WHERE workspace IN (${scannedIds.map(() => '?').join(', ')})`).all(...scannedIds) as { id: string }[]
      )
        .map((row) => row.id)
        .filter((id) => !keep.has(id));
      const drop = sqlite.prepare('DELETE FROM memory_entities WHERE id = ?');
      const unlink = sqlite.prepare('DELETE FROM memory_entity_links WHERE entity_id = ?');
      for (const id of stale) {
        unlink.run(id);
        drop.run(id);
      }
    }
    const insertEdge = sqlite.prepare('INSERT OR IGNORE INTO memory_edges (src, dst, kind) VALUES (?, ?, ?)');
    const edges: GraphEdge[] = [...scanned.flatMap((item) => item.graph.edges), ...cross];
    for (const edge of edges) {
      insertEdge.run(edge.src, edge.dst, edge.kind);
      result.edges += 1;
    }

    const upsertProfile = sqlite.prepare(
      `INSERT INTO project_profiles (workspace, auto_json, summary, manual_summary, updated_at) VALUES (?, ?, ?, NULL, ?)
       ON CONFLICT (workspace) DO UPDATE SET auto_json = excluded.auto_json, summary = excluded.summary, updated_at = excluded.updated_at`
    );
    for (const item of scanned) {
      if (!selected.has(item.id)) continue;
      const related = new Set<string>();
      for (const edge of cross) {
        const left = owner.get(edge.src);
        const right = owner.get(edge.dst);
        if (left === item.id && right && right !== item.id) related.add(right);
        if (right === item.id && left && left !== item.id) related.add(left);
      }
      const auto = { ...buildProfile(item.graph, { relatedRepos: [...related] }), workspace: item.id };
      upsertProfile.run(item.id, JSON.stringify(auto), renderProfile(auto, conventionsOf(db, item.id)), now);
      result.profiles += 1;
      result.workspaces.push(item.id);
    }

    // Link stored memories to the entities their text names. Existing links stay.
    const memoryIds = (sqlite.prepare("SELECT id FROM memories WHERE status != 'forgotten' AND origin_workspace IS NOT NULL").all() as { id: string }[]).map(
      (row) => row.id
    );
    for (const id of memoryIds) {
      const before = (sqlite.prepare('SELECT COUNT(*) AS n FROM memory_entity_links WHERE memory_id = ?').get(id) as { n: number }).n;
      linkMemoryEntities(db, id, [], { replace: false });
      const after = (sqlite.prepare('SELECT COUNT(*) AS n FROM memory_entity_links WHERE memory_id = ?').get(id) as { n: number }).n;
      result.links += after - before;
      reindexMemory(db, id);
    }
  });
  return result;
}

export function getProjectProfile(db: AccDatabase, workspace: string): StoredProfile | null {
  const row = db.$sqlite.prepare('SELECT * FROM project_profiles WHERE workspace = ?').get(workspace) as
    { workspace: string; auto_json: string; summary: string; manual_summary: string | null; updated_at: string } | undefined;
  if (!row) return null;
  return {
    workspace: row.workspace,
    auto: JSON.parse(row.auto_json) as ProjectProfileAuto,
    summary: row.summary,
    manualSummary: row.manual_summary,
    updatedAt: row.updated_at,
  };
}

/** The text an agent should see: the hand-written summary when there is one, else the generated one. */
export function profileText(profile: StoredProfile | null): string {
  return profile ? (profile.manualSummary?.trim() ? profile.manualSummary.trim() : profile.summary) : '';
}

/** Set or clear (`null`) the hand-written summary. It survives later scans. */
export function setManualProfile(db: AccDatabase, workspace: string, text: string | null, now: number = Date.now()): void {
  const existing = getProjectProfile(db, workspace);
  const value = text?.trim() ? text.trim().slice(0, 500) : null;
  if (!existing) {
    db.$sqlite
      .prepare('INSERT INTO project_profiles (workspace, auto_json, summary, manual_summary, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(workspace, JSON.stringify({ workspace, stack: [], monorepo: null, scripts: {}, relatedRepos: [] }), '', value, new Date(now).toISOString());
    return;
  }
  db.$sqlite.prepare('UPDATE project_profiles SET manual_summary = ?, updated_at = ? WHERE workspace = ?').run(value, new Date(now).toISOString(), workspace);
}

export interface GraphView {
  entities: { id: string; kind: string; name: string; workspace: string; memories: number }[];
  edges: { src: string; dst: string; kind: string }[];
}

/** Stored graph for the dashboard (spec M4 shows it; M1 only persists and exposes it). */
export function readGraph(db: AccDatabase, workspace?: string): GraphView {
  const entities = plainRows(
    db.$sqlite
      .prepare(
        `SELECT e.id, e.kind, e.name, e.workspace, (SELECT COUNT(*) FROM memory_entity_links l WHERE l.entity_id = e.id) AS memories
         FROM memory_entities e ${workspace ? 'WHERE e.workspace = ?' : ''} ORDER BY e.workspace, e.kind, e.name`
      )
      .all(...(workspace ? [workspace] : [])) as GraphView['entities']
  );
  const ids = new Set(entities.map((entity) => entity.id));
  const edges = (db.$sqlite.prepare('SELECT src, dst, kind FROM memory_edges ORDER BY kind, src, dst').all() as GraphView['edges']).filter(
    (edge) => ids.has(edge.src) || ids.has(edge.dst)
  );
  return { entities, edges: plainRows(edges) };
}

/** Kinds of node the map can hold. `service` is reserved for backend services (none are scanned yet). */
export const GRAPH_NODE_KINDS = ['repo', 'package', 'module', 'lib', 'service', 'memory'] as const;
export type GraphNodeKind = (typeof GRAPH_NODE_KINDS)[number];

export interface GraphNode {
  id: string;
  /** `repo`, `package`, `module`, `lib` (and later `service`) for scanned entities; `memory` for a stored memory. */
  kind: string;
  label: string;
  /** Repo the node belongs to (for a memory: the repo it came from, null for none). */
  workspace: string | null;
  /** Entities: how many memories name them. Memories: how many entities they name. */
  memories: number;
  memory?: { id: string; type: string; status: string; count: number; scope: string };
  /** Repo nodes: how many sessions ran in it. */
  sessions?: number;
  /** Memory nodes: the latest sessions it came from (up to 5). */
  sessionIds?: string[];
}

export interface GraphLinkView {
  src: string;
  dst: string;
  /** `contains`, `uses`, `depends_on`, `shares_lib`, `shares_package` or `mentions` (memory to entity). */
  kind: string;
}

export interface GraphMap {
  nodes: GraphNode[];
  links: GraphLinkView[];
  /** Nodes left out to keep the picture readable. */
  omitted: number;
}

export const GRAPH_NODE_CAP = 600;
const GRAPH_MEMORY_CAP = 1500;
const UNASSIGNED = 'unassigned';

/**
 * The graph the dashboard draws: repos, packages, modules, libs, the memories that name them, and the edges between them.
 * With `workspace` it shows that repo and whatever it shares with other repos. When there are more than `GRAPH_NODE_CAP`
 * nodes the ones with no memory and no cross-repo edge go first.
 */
export function readGraphMap(db: AccDatabase, options: { workspace?: string; cap?: number } = {}): GraphMap {
  const cap = options.cap ?? GRAPH_NODE_CAP;
  const sqlite = db.$sqlite;
  const entities = sqlite
    .prepare(
      `SELECT e.id, e.kind, e.name, e.workspace, (SELECT COUNT(*) FROM memory_entity_links l JOIN memories m ON m.id = l.memory_id
          WHERE l.entity_id = e.id AND m.status IN ('active', 'pending')) AS memories FROM memory_entities e`
    )
    .all() as { id: string; kind: string; name: string; workspace: string; memories: number }[];
  const allEdges = (sqlite.prepare('SELECT src, dst, kind FROM memory_edges').all() as unknown as GraphLinkView[]).map((edge) => ({
    src: edge.src,
    dst: edge.dst,
    kind: edge.kind,
  }));
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const keep = new Set<string>();
  if (options.workspace) {
    for (const entity of entities) if (entity.workspace === options.workspace) keep.add(entity.id);
    for (const edge of allEdges) {
      if (!edge.kind.startsWith('shares_')) continue;
      if (keep.has(edge.src) && byId.has(edge.dst)) keep.add(edge.dst);
      if (keep.has(edge.dst) && byId.has(edge.src)) keep.add(edge.src);
    }
  } else for (const entity of entities) keep.add(entity.id);

  const shared = new Set<string>();
  for (const edge of allEdges) {
    if (!edge.kind.startsWith('shares_')) continue;
    shared.add(edge.src);
    shared.add(edge.dst);
  }
  let chosen = entities.filter((entity) => keep.has(entity.id));
  let omitted = 0;
  if (chosen.length > cap) {
    const rank = (entity: (typeof chosen)[number]): number =>
      entity.kind === 'repo' ? 0 : entity.memories > 0 ? 1 : shared.has(entity.id) ? 2 : entity.kind === 'package' ? 3 : 4;
    chosen = [...chosen].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)).slice(0, cap);
    omitted = keep.size - chosen.length;
  }
  const ids = new Set(chosen.map((entity) => entity.id));
  const nodes: GraphNode[] = chosen.map((entity) => ({
    id: entity.id,
    kind: entity.kind,
    label: entity.name,
    workspace: entity.workspace,
    memories: Number(entity.memories),
  }));
  const links: GraphLinkView[] = allEdges.filter((edge) => ids.has(edge.src) && ids.has(edge.dst));

  const sessionCounts = new Map(
    (sqlite.prepare('SELECT workspace_id AS ws, COUNT(*) AS n FROM agent_sessions GROUP BY workspace_id').all() as { ws: string; n: number }[]).map((row) => [
      row.ws,
      Number(row.n),
    ])
  );
  for (const node of nodes) if (node.kind === 'repo') node.sessions = sessionCounts.get(node.workspace ?? '') ?? 0;

  // Every live memory of the repos shown (linked to an entity or not), so the drill-down can group the unlinked ones.
  const rows = sqlite
    .prepare(
      `SELECT m.id, m.text, m.type, m.status, m.count, m.scope, m.origin_workspace AS workspace FROM memories m
        WHERE m.status IN ('active', 'pending') AND (m.origin_workspace IS NULL OR m.origin_workspace <> ?)
        ORDER BY m.pinned DESC, m.count DESC, m.updated_at DESC`
    )
    .all(UNASSIGNED) as { id: string; text: string; type: string; status: string; count: number; scope: string; workspace: string | null }[];
  const entityLinks = new Map<string, string[]>();
  for (const row of sqlite.prepare('SELECT memory_id AS memoryId, entity_id AS entityId FROM memory_entity_links').all() as {
    memoryId: string;
    entityId: string;
  }[]) {
    if (!ids.has(row.entityId)) continue;
    (entityLinks.get(row.memoryId) ?? entityLinks.set(row.memoryId, []).get(row.memoryId)!).push(row.entityId);
  }
  const sessionsOf = new Map<string, string[]>();
  for (const row of sqlite
    .prepare(
      'SELECT s.memory_id AS memoryId, s.session_id AS sessionId FROM memory_sources s JOIN agent_sessions a ON a.id = s.session_id WHERE s.session_id IS NOT NULL ORDER BY a.last_event_at DESC'
    )
    .all() as { memoryId: string; sessionId: string }[]) {
    const list = sessionsOf.get(row.memoryId) ?? sessionsOf.set(row.memoryId, []).get(row.memoryId)!;
    if (list.length < 5 && !list.includes(row.sessionId)) list.push(row.sessionId);
  }
  const memoryNodes: GraphNode[] = [];
  for (const row of rows) {
    const linked = entityLinks.get(row.id) ?? [];
    // With one repo picked, keep its memories and the ones that name something in the picture.
    const inScope = !options.workspace ? true : row.workspace === options.workspace || linked.length > 0;
    if (!inScope) continue;
    if (memoryNodes.length >= GRAPH_MEMORY_CAP) {
      omitted += 1;
      continue;
    }
    const node: GraphNode = {
      id: `memory:${row.id}`,
      kind: 'memory',
      label: row.text.length > 140 ? `${row.text.slice(0, 139)}…` : row.text,
      workspace: row.workspace,
      memories: linked.length,
      memory: { id: row.id, type: row.type, status: row.status, count: row.count, scope: row.scope },
      sessionIds: sessionsOf.get(row.id) ?? [],
    };
    memoryNodes.push(node);
    for (const entityId of linked) links.push({ src: node.id, dst: entityId, kind: 'mentions' });
  }
  return { nodes: [...nodes, ...memoryNodes], links, omitted };
}
