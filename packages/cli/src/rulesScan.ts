import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, scanWorkspace, type RepoFacts } from '@acc/core';
import { resolveAccRoot } from './engine.js';
import { storedWorkspaces } from './switches.js';

export interface ScanResult {
  facts: RepoFacts;
  file: string;
}

/** Repo path of a workspace id: from acc.db (set by `acc sync`). Throws with the next step when it is unknown. */
export function workspacePath(start: string, workspaceId: string): string {
  const root = resolveAccRoot(start);
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  if (!config.workspaces.some((item) => item.id === workspaceId))
    throw new Error(`Unknown workspace ${workspaceId}. Register it under workspaces in acc.config.yaml.`);
  const stored = storedWorkspaces().find((item) => item.id === workspaceId);
  if (!stored) throw new Error(`${workspaceId} has not been synced on this machine. Run acc sync in that repo first.`);
  if (!existsSync(stored.path)) throw new Error(`${workspaceId}: path ${stored.path} no longer exists.`);
  return stored.path;
}

/** `acc rules scan <workspace>`: deterministic facts, written to registry/project/<id>/facts.json. */
export function rulesScan(start: string, workspaceId: string): ScanResult {
  const root = resolveAccRoot(start);
  const facts = scanWorkspace(workspacePath(start, workspaceId), workspaceId);
  const file = path.join(root, 'registry', 'project', workspaceId, 'facts.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(facts, null, 2)}\n`);
  return { facts, file };
}

export function formatScan(result: ScanResult): string {
  const { facts } = result;
  const names = [...(facts.root ? [facts.root] : []), ...facts.packages].flatMap((item) => item.frameworks);
  return [
    `scanned ${facts.workspaceId}`,
    `  package manager ${facts.packageManager ?? 'unknown'}${facts.monorepo ? `, monorepo (${facts.monorepo.tool ?? 'workspaces'}, ${facts.packages.length} packages)` : ''}`,
    `  frameworks ${[...new Set(names)].join(', ') || 'none detected'}`,
    `  tsconfigs ${facts.tsconfigs.length}, path aliases ${facts.tsconfigs.reduce((sum, item) => sum + Object.keys(item.paths).length, 0)}`,
    `  existing guidance ${facts.existingGuidance.length}, constitution headings ${facts.specKit.constitutionHeadings.length}`,
    `  wrote ${path.relative(process.cwd(), result.file) || result.file}`,
  ].join('\n');
}
