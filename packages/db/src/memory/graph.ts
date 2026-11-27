import { existsSync } from 'node:fs';
import { buildProfile, linkRepos, renderProfile, scanRepo, type GraphEdge, type ProjectProfileAuto, type RepoGraph } from '@acc/core';
import type { AccDatabase } from '../client.js';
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
  const entities = db.$sqlite
    .prepare(
      `SELECT e.id, e.kind, e.name, e.workspace, (SELECT COUNT(*) FROM memory_entity_links l WHERE l.entity_id = e.id) AS memories
         FROM memory_entities e ${workspace ? 'WHERE e.workspace = ?' : ''} ORDER BY e.workspace, e.kind, e.name`
    )
    .all(...(workspace ? [workspace] : [])) as GraphView['entities'];
  const ids = new Set(entities.map((entity) => entity.id));
  const edges = (db.$sqlite.prepare('SELECT src, dst, kind FROM memory_edges ORDER BY kind, src, dst').all() as GraphView['edges']).filter(
    (edge) => ids.has(edge.src) || ids.has(edge.dst)
  );
  return { entities, edges };
}
