/** Entity kinds persisted later as `memory_entities.kind` (M1). */
export type EntityKind = 'repo' | 'package' | 'module' | 'lib' | 'file';

/** Edge kinds for `memory_edges.kind` (M1). Cross-repo kinds come from `linkRepos`. */
export type EdgeKind = 'contains' | 'depends_on' | 'uses' | 'shares_lib' | 'shares_package';

export interface GraphEntity {
  id: string;
  kind: EntityKind;
  name: string;
  workspace: string;
  meta?: Record<string, unknown>;
}

export interface GraphEdge {
  src: string;
  dst: string;
  kind: EdgeKind;
}

export interface RepoGraph {
  /** Stable workspace id (directory basename). */
  workspace: string;
  /** Absolute root path that was scanned. */
  root: string;
  entities: GraphEntity[];
  edges: GraphEdge[];
}

export interface ProjectProfileAuto {
  workspace: string;
  stack: { name: string; version?: string }[];
  monorepo: { tool: string | null; packages: string[] } | null;
  scripts: { build?: string; test?: string; lint?: string; dev?: string };
  relatedRepos: string[];
}

export const PROFILE_MAX_BYTES = 500;
