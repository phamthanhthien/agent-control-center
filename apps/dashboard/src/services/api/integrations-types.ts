/*
 * Bodies of GET /api/v1/integrations/{targets,mcp} and /api/v1/speckit*. The server types them as `object` because the
 * shaping lives in packages/cli (src/commands/integrations-data.ts), which a browser app cannot import. These
 * interfaces mirror that file; keep them in step with it.
 */

export interface TargetRow {
  label: string;
  value: string;
  mono?: boolean;
  truncate?: boolean;
}

export interface TargetCard {
  id: string;
  name: string;
  letter: string;
  chart: 1 | 2 | 3 | 4 | 5 | null;
  meta: string;
  custom: boolean;
  enabled: boolean;
  tags: { label: string; on: boolean }[];
  rows: TargetRow[];
  drift: number;
  offByDefault: boolean;
  files: number;
  workspaces: number;
}

export interface MatrixCell {
  kind: 'ok' | 'drift' | 'off' | 'skipped';
  n: number;
}

export interface TargetsData {
  cards: TargetCard[];
  matrix: { columns: { id: string; name: string }[]; rows: { id: string; cells: MatrixCell[] }[] };
  totalWorkspaces: number;
}

export interface McpAdapterCol {
  id: string;
  short: string;
  name: string;
  on: boolean;
}

export interface McpServerRow {
  id: string;
  enabled: boolean;
  transport: 'stdio' | 'http';
  command: string;
  env: string[];
  profiles: string[];
  scopeUser: boolean;
  source: boolean;
  delivery: boolean[];
  lint: string | null;
}

export interface HookRow {
  name: string;
  command: string;
  event: string;
  canonical: string;
  drift: number;
}

export interface HookAdapterRow {
  short: string;
  name: string;
  path: string;
  on: boolean;
  hooks: number;
  drift: number;
}

export interface McpData {
  adapters: McpAdapterCol[];
  servers: McpServerRow[];
  hooks: HookRow[];
  hookAdapters: HookAdapterRow[];
  lint: { file: string; message: string }[];
}

export interface SpeckitWorkspace {
  id: string;
  pathMissing: boolean;
  installed: boolean;
  integrations: string[];
  preset: string | null;
}

export interface SpeckitConstitution {
  id: string;
  version: string | null;
  amended: string | null;
  status: 'present' | 'behind' | 'none';
  latest: string | null;
}

export interface SpeckitSpecRow {
  workspace: string;
  name: string;
  /** One entry per Spec Kit stage: 'd' done, 'r' running, '' not started. */
  phases: ('d' | 'r' | '')[];
  done: number;
  total: number;
  updated: string;
  agents: string[];
  agent: { id: string; source: 'assigned' | 'session' } | null;
  skipClarify: boolean;
}

export interface SpeckitData {
  specifyVersion: string | null;
  presetName: string;
  presetFiles: number;
  integrationsInUse: string[];
  integrationTotal: number;
  workspaces: SpeckitWorkspace[];
  constitutions: SpeckitConstitution[];
  specs: SpeckitSpecRow[];
  repoIds: string[];
}

export interface SpeckitExtension {
  id: string;
  title: string | null;
  files: string[];
}
