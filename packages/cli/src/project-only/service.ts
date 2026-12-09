import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { loadRegistry, resolveKeep, type KeepItem, type ProjectOnlySetting } from '@acc/core';
import { closeDatabase, listMemories, openDatabase, readProjectOnly, refreshMemoryInject, resolveMemoryId, writeProjectOnly, type AccDatabase } from '@acc/db';
import { measureBudget } from '../budget/service.js';
import { accHome, resolveAccRoot, syncRepo } from '../commands/engine.js';

/*
 * Project-only mode of a workspace, for the CLI and the dashboard: read the setting, preview what turning it on or off does to the
 * files and the context budget (nothing is stored or written), and apply it (store, sync, refresh the session-start block).
 */

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

function withDb<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(dbFile());
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

function workspaceRepo(db: AccDatabase, workspaceId: string): string {
  const row = db.$sqlite.prepare('SELECT path FROM workspaces WHERE id = ?').get(workspaceId) as { path: string } | undefined;
  if (!row) throw new Error(`Unknown workspace: ${workspaceId}`);
  return row.path;
}

export function readWorkspaceProjectOnly(workspaceId: string): ProjectOnlySetting {
  if (!existsSync(dbFile())) return { on: false, keep: [] };
  return withDb((db) => readProjectOnly(db, workspaceId));
}

export interface KeepOption {
  kind: KeepItem['kind'];
  id: string;
  title: string;
  /** The memory is pinned (memories only). */
  pinned?: boolean;
}

/** Global items the owner may keep: what the picker lists. Project rules, locked rules and repo-owned skills are never global. */
export function keepOptions(workspaceId: string, accRoot?: string): KeepOption[] {
  const repo = withDb((db) => workspaceRepo(db, workspaceId));
  const registry = loadRegistry(accRoot ?? resolveAccRoot(repo));
  const options: KeepOption[] = [
    ...registry.rules
      .filter((rule) => rule.workspaceId === undefined && !rule.locked)
      .map((rule): KeepOption => ({ kind: 'rule', id: rule.id, title: rule.title })),
    ...registry.skills.map((skill): KeepOption => ({ kind: 'skill', id: skill.name, title: skill.description || skill.name })),
    ...registry.prompts.map((prompt): KeepOption => ({ kind: 'prompt', id: prompt.id, title: prompt.title })),
  ];
  const memories = withDb((db) => listMemories(db, { scope: 'global', status: ['active'], pinned: true, includeUnassigned: true, limit: 50 }).rows);
  for (const memory of memories) options.push({ kind: 'memory', id: memory.id, title: memory.text, pinned: true });
  return options;
}

/** Turns what the owner typed into stored allowlist entries; throws on a name that matches nothing. */
export function parseKeepTokens(workspaceId: string, tokens: string[], accRoot?: string): KeepItem[] {
  const repo = withDb((db) => workspaceRepo(db, workspaceId));
  const registry = loadRegistry(accRoot ?? resolveAccRoot(repo));
  const { keep, unknown } = resolveKeep(tokens, {
    rules: registry.rules.filter((rule) => rule.workspaceId === undefined && !rule.locked).map((rule) => rule.id),
    skills: registry.skills.map((skill) => skill.name),
    prompts: registry.prompts.map((prompt) => prompt.id),
  });
  if (unknown.length > 0) throw new Error(`Not a global rule, skill, prompt or memory: ${unknown.join(', ')}`);
  // A memory is stored under its full id, so a short id typed from the session-start block still matches.
  return withDb((db) =>
    keep.map((item) => {
      if (item.kind !== 'memory') return item;
      try {
        return { kind: 'memory' as const, id: resolveMemoryId(db, item.id.replace(/^mem:/, '')) };
      } catch {
        throw new Error(`No memory ${item.id}`);
      }
    })
  );
}

export interface ProjectOnlyFile {
  path: string;
  /** Agent the file is for (`acc` is the shared `.acc/` folder). */
  targetId: string;
  change: 'remove' | 'add' | 'clean' | 'kept-modified';
}

export interface ProjectOnlyPreview {
  workspaceId: string;
  current: ProjectOnlySetting;
  next: ProjectOnlySetting;
  /** Per agent: the tokens ACC puts into its context now and after the change. */
  agents: { agentId: string; before: number; after: number }[];
  files: ProjectOnlyFile[];
}

function exists(repo: string, relative: string): boolean {
  return lstatSync(path.join(repo, ...relative.split('/')), { throwIfNoEntry: false }) !== undefined;
}

/** What a change of the mode would do. Writes nothing and stores nothing. */
export async function previewProjectOnly(workspaceId: string, next: ProjectOnlySetting, options: { accRoot?: string } = {}): Promise<ProjectOnlyPreview> {
  const { repo, current } = withDb((db) => ({ repo: workspaceRepo(db, workspaceId), current: readProjectOnly(db, workspaceId) }));
  const accRoot = options.accRoot ?? resolveAccRoot(repo);
  const before = await measureBudget(workspaceId, { accRoot, projectOnly: current });
  const after = await measureBudget(workspaceId, { accRoot, projectOnly: next });
  const files: ProjectOnlyFile[] = [];
  for (const file of after.plan.files) {
    if (file.status === 'remove' || file.status === 'clean' || file.status === 'kept-modified') {
      files.push({ path: file.path, targetId: file.targetId, change: file.status });
    } else if (file.status === 'managed' && !exists(repo, file.path)) {
      files.push({ path: file.path, targetId: file.targetId, change: 'add' });
    }
  }
  // A file that the stored setting already removes is no news: only the difference against now is shown.
  const known = new Set(before.plan.files.filter((file) => file.status === 'remove' || file.status === 'clean').map((file) => `${file.targetId}:${file.path}`));
  return {
    workspaceId,
    current,
    next,
    agents: before.report.agents.map((agent) => ({
      agentId: agent.agentId,
      before: agent.total,
      after: after.report.agents.find((entry) => entry.agentId === agent.agentId)?.total ?? agent.total,
    })),
    files: files
      .filter((file) => !(file.change === 'remove' && known.has(`${file.targetId}:${file.path}`)))
      .sort((a, b) => a.targetId.localeCompare(b.targetId) || a.path.localeCompare(b.path)),
  };
}

export interface ProjectOnlyApplied {
  setting: ProjectOnlySetting;
  message: string;
}

/** Store the mode, sync the workspace so the files follow, and rewrite the session-start blocks. */
export async function applyProjectOnly(workspaceId: string, next: ProjectOnlySetting, options: { accRoot?: string } = {}): Promise<ProjectOnlyApplied> {
  const repo = withDb((db) => {
    const found = workspaceRepo(db, workspaceId);
    writeProjectOnly(db, workspaceId, next.on, next.keep);
    return found;
  });
  await syncRepo(repo, { ...(options.accRoot ? { accRoot: options.accRoot } : {}) });
  withDb((db) => {
    try {
      refreshMemoryInject(db, accHome());
    } catch {
      // The next ingest rewrites it.
    }
  });
  return {
    setting: next,
    message: next.on
      ? `Project-only mode is on for ${workspaceId}${next.keep.length ? `; keeping ${next.keep.map((item) => `${item.kind}:${item.id}`).join(', ')}` : ''}.`
      : `Project-only mode is off for ${workspaceId}: the global rules, skills and memories are back.`,
  };
}
