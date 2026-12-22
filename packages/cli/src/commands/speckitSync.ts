import path from 'node:path';
import {
  readSpeckitInstall,
  readSpeckitSkillFile,
  resolveArtifactState,
  SPECKIT_INTEGRATION_TARGET,
  speckitManagedDirs,
  type ArtifactSwitch,
  type OutputFile,
  type SpeckitInstall,
  type SpeckitSkillCopy,
} from '@acc/core';
import { renderClaudeSpeckitSkills } from '@acc/adapters-claude-code';
import { renderCodexSpeckitSkills } from '@acc/adapters-codex';
import { renderCursorSpeckitSkills } from '@acc/adapters-cursor';
import { renderKiroSpeckitSkills } from '@acc/adapters-kiro';

const RENDER: Record<string, (skills: SpeckitSkillCopy[]) => OutputFile[]> = {
  cursor: renderCursorSpeckitSkills,
  kiro: renderKiroSpeckitSkills,
  'claude-code': renderClaudeSpeckitSkills,
  codex: renderCodexSpeckitSkills,
};

/** Paths ACC writes for Spec Kit skills, in any tool: `<dir>/speckit-<name>/SKILL.md`. */
export const SPECKIT_COPY_PATH = /^\.(?:cursor|kiro|claude|agents)\/skills\/(speckit-[^/]+)\/SKILL\.md$/;

export interface SpeckitPlan {
  install: SpeckitInstall | null;
  files: OutputFile[];
  /** Enabled targets that Spec Kit installed itself, so ACC wrote nothing for them. */
  managedBySpeckit: string[];
}

/**
 * Native copies of the indexed Spec Kit skills for each enabled tool that Spec Kit did not install in this repo.
 * The source files are never touched. A skill switched off for the repo is not copied.
 */
export function planSpeckitCopies(
  repo: string,
  workspaceId: string,
  targets: string[],
  switches: ArtifactSwitch[],
  contentMode: string,
  deferred?: (name: string) => boolean
): SpeckitPlan {
  const install = readSpeckitInstall(repo);
  if (!install) return { install: null, files: [], managedBySpeckit: [] };
  const speckitTargets = new Set(install.integrations.map((key) => SPECKIT_INTEGRATION_TARGET[key]).filter((id): id is string => Boolean(id)));
  const managedBySpeckit = targets.filter((id) => speckitTargets.has(id));
  if (contentMode === 'mcp-only') return { install, files: [], managedBySpeckit };
  const copies: SpeckitSkillCopy[] = [];
  for (const skill of install.skills) {
    if (!resolveArtifactState({ kind: 'skill', id: skill.name }, workspaceId, switches).on) continue;
    if (deferred?.(skill.name)) continue;
    const file = readSpeckitSkillFile(repo, skill);
    if (file) copies.push({ name: skill.name, markdown: file.skillMarkdown });
  }
  const owned = new Set(speckitManagedDirs(repo));
  const files: OutputFile[] = [];
  for (const target of targets) {
    const render = RENDER[target];
    if (!render || speckitTargets.has(target)) continue;
    // Belt and braces: never write inside a folder named in a Spec Kit integration manifest.
    files.push(...render(copies).filter((file) => !owned.has(path.posix.dirname(path.posix.dirname(file.path)))));
  }
  return { install, files, managedBySpeckit };
}

/** Previously written ACC copies that are no longer wanted (skill gone, switched off, or Spec Kit took the tool over). */
export function staleSpeckitCopies(rows: { path: string; targetId: string; status: string }[], keep: Set<string>, repo: string): OutputFile[] {
  const owned = new Set(speckitManagedDirs(repo));
  return rows
    .filter((row) => row.status === 'managed' && SPECKIT_COPY_PATH.test(row.path) && !keep.has(row.path))
    .filter((row) => !owned.has(path.posix.dirname(path.posix.dirname(row.path))))
    .map((row) => ({ path: row.path, scope: 'workspace' as const, targetId: row.targetId, content: '' }));
}
