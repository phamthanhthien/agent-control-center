/*
 * Project-only mode of a workspace: agents in the repo get the project's own rules, skills and memory, without the
 * global ones (registry rules, registry skills, prompts, global memories). Pure decisions only; the setting itself is
 * stored in acc.db (`workspaces.project_only`, `workspaces.project_keep`) and read by the callers.
 */

export type KeepKind = 'rule' | 'skill' | 'prompt' | 'memory';

/** A global item the owner keeps although the mode is on. */
export interface KeepItem {
  kind: KeepKind;
  id: string;
}

export interface ProjectOnlySetting {
  on: boolean;
  keep: KeepItem[];
}

export const PROJECT_ONLY_OFF: ProjectOnlySetting = { on: false, keep: [] };

const KEEP_KINDS: readonly KeepKind[] = ['rule', 'skill', 'prompt', 'memory'];

export function keepKey(item: KeepItem): string {
  return `${item.kind}:${item.id}`;
}

/** Stored form of the allowlist: sorted `kind:id` strings, no duplicates. */
export function serializeKeep(keep: readonly KeepItem[]): string[] {
  return [...new Set(keep.map(keepKey))].sort();
}

/** Reads the stored form back. Anything that is not a `kind:id` string is dropped. */
export function parseStoredKeep(value: unknown): KeepItem[] {
  if (!Array.isArray(value)) return [];
  const out: KeepItem[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const at = entry.indexOf(':');
    const kind = entry.slice(0, at) as KeepKind;
    const id = entry.slice(at + 1);
    if (at > 0 && id && KEEP_KINDS.includes(kind)) out.push({ kind, id });
  }
  return out;
}

export interface KeepCatalog {
  rules: readonly string[];
  skills: readonly string[];
  prompts: readonly string[];
}

/**
 * Turns what the owner typed (`--keep commit-rules,skill:daily-report`) into allowlist entries. A bare name matches the
 * rule, the skill and the prompt of that name; a name that matches none of them is an error, so a typo never passes
 * silently. `memory:<id>` is accepted as written (memory ids are checked against the database by the caller).
 */
export function resolveKeep(tokens: readonly string[], catalog: KeepCatalog): { keep: KeepItem[]; unknown: string[] } {
  const keep: KeepItem[] = [];
  const unknown: string[] = [];
  const pools: Record<Exclude<KeepKind, 'memory'>, readonly string[]> = { rule: catalog.rules, skill: catalog.skills, prompt: catalog.prompts };
  for (const raw of tokens) {
    const token = raw.trim();
    if (!token) continue;
    const at = token.indexOf(':');
    const prefix = at > 0 ? (token.slice(0, at) as KeepKind) : null;
    if (prefix && KEEP_KINDS.includes(prefix)) {
      const id = token.slice(at + 1);
      if (!id) unknown.push(token);
      else if (prefix === 'memory' || pools[prefix].includes(id)) keep.push({ kind: prefix, id });
      else unknown.push(token);
      continue;
    }
    const hits = (Object.keys(pools) as (keyof typeof pools)[]).filter((kind) => pools[kind].includes(token));
    if (hits.length === 0) unknown.push(token);
    else for (const kind of hits) keep.push({ kind, id: token });
  }
  const seen = new Set<string>();
  return {
    keep: keep.filter((item) => (seen.has(keepKey(item)) ? false : (seen.add(keepKey(item)), true))),
    unknown,
  };
}

export interface ScopedArtifact {
  kind: 'rule' | 'skill' | 'prompt';
  id: string;
  /** Set for a project rule: it belongs to one workspace, so it is never global. */
  projectWorkspace?: string;
  /** A locked rule (the bootstrap rule) can never be left out. */
  locked?: boolean;
  /** Owned by the repo or chosen for it (Spec Kit skills, tool skills): never global. */
  repoOwned?: boolean;
}

/** True when project-only mode keeps this artifact out of the workspace's context. */
export function hiddenByProjectOnly(artifact: ScopedArtifact, setting: ProjectOnlySetting): boolean {
  if (!setting.on) return false;
  if (artifact.projectWorkspace !== undefined || artifact.repoOwned === true || artifact.locked === true) return false;
  return !setting.keep.some((item) => item.kind === artifact.kind && item.id === artifact.id);
}

/** Ids of the global memories the owner keeps (`memory:<id>` entries; a short id prefix is allowed). */
export function keptMemoryIds(setting: ProjectOnlySetting): string[] {
  return setting.keep.filter((item) => item.kind === 'memory').map((item) => item.id);
}
