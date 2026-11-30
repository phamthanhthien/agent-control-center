import type { LintIssue } from './lint.js';

export type ArtifactKind = 'rule' | 'skill';
export type SwitchChoice = 'on' | 'off';

/** One stored choice. `workspaceId: null` is the global switch. */
export interface ArtifactSwitch {
  kind: ArtifactKind;
  artifactId: string;
  workspaceId: string | null;
  state: SwitchChoice;
}

/** What the resolver needs to know about a rule or skill. */
export interface SwitchSubject {
  kind: ArtifactKind;
  id: string;
  /** Frontmatter `enabled`; true when absent. */
  enabled?: boolean;
  /** Frontmatter `locked`; skills are never locked. */
  locked?: boolean;
  /** Set for a project rule: it applies to this workspace only. */
  projectWorkspace?: string;
}

/** The switch subject of a rule. Project rules carry the workspace they belong to. */
export function ruleSubject(rule: { id: string; enabled?: boolean; locked?: boolean; workspaceId?: string }): SwitchSubject {
  return {
    kind: 'rule',
    id: rule.id,
    enabled: rule.enabled,
    locked: rule.locked,
    ...(rule.workspaceId !== undefined ? { projectWorkspace: rule.workspaceId } : {}),
  };
}

export interface ArtifactState {
  on: boolean;
  decidedBy: 'locked' | 'workspace' | 'global' | 'default' | 'scope';
}

function find(switches: readonly ArtifactSwitch[], subject: SwitchSubject, workspaceId: string | null): ArtifactSwitch | undefined {
  return switches.find((item) => item.kind === subject.kind && item.artifactId === subject.id && item.workspaceId === workspaceId);
}

/**
 * The one place that decides whether a rule or skill is on (spec: locked, then repo, then global, then default).
 * Pure: the caller passes the switches it read from the database. Pass `workspaceId: null` for the global view.
 */
export function resolveArtifactState(subject: SwitchSubject, workspaceId: string | null, switches: readonly ArtifactSwitch[]): ArtifactState {
  if (subject.projectWorkspace !== undefined) {
    // A project rule belongs to one workspace: it is never on elsewhere, and a global switch does not reach it.
    if (workspaceId !== subject.projectWorkspace) return { on: false, decidedBy: 'scope' };
    if (subject.locked === true) return { on: true, decidedBy: 'locked' };
    const own = find(switches, subject, workspaceId);
    if (own) return { on: own.state === 'on', decidedBy: 'workspace' };
    return { on: subject.enabled !== false, decidedBy: 'default' };
  }
  if (subject.locked === true) return { on: true, decidedBy: 'locked' };
  if (workspaceId !== null) {
    const own = find(switches, subject, workspaceId);
    if (own) return { on: own.state === 'on', decidedBy: 'workspace' };
  }
  const global = find(switches, subject, null);
  if (global) return { on: global.state === 'on', decidedBy: 'global' };
  return { on: subject.enabled !== false, decidedBy: 'default' };
}

/** Checks stored switches against the registry. Orphans stay in the database and are only reported. */
export function lintSwitches(
  switches: readonly ArtifactSwitch[],
  known: { rules: { id: string; locked: boolean; projectWorkspace?: string }[]; skills: { id: string }[]; workspaceIds: string[] }
): LintIssue[] {
  const issues: LintIssue[] = [];
  for (const item of switches) {
    const where = item.workspaceId ? ` --workspace ${item.workspaceId}` : '';
    const label = `${item.kind} switch ${item.artifactId}${item.workspaceId ? ` in ${item.workspaceId}` : ' (global)'}`;
    const artifact =
      item.kind === 'rule' ? known.rules.find((rule) => rule.id === item.artifactId) : known.skills.find((skill) => skill.id === item.artifactId);
    if (!artifact) {
      issues.push({ file: 'acc.db', message: `orphaned ${label}: no such ${item.kind}. Remove it with: acc ${item.kind} inherit ${item.artifactId}${where}` });
      continue;
    }
    if (item.workspaceId !== null && !known.workspaceIds.includes(item.workspaceId)) {
      issues.push({ file: 'acc.db', message: `orphaned ${label}: unknown workspace. Remove it with: acc ${item.kind} inherit ${item.artifactId}${where}` });
      continue;
    }
    if (item.kind === 'rule' && 'projectWorkspace' in artifact && artifact.projectWorkspace && item.workspaceId !== artifact.projectWorkspace) {
      issues.push({
        file: 'acc.db',
        message: `${label} has no effect: the rule belongs to ${artifact.projectWorkspace}. Remove it with: acc rule inherit ${item.artifactId}${where}`,
      });
      continue;
    }
    if (item.state === 'off' && 'locked' in artifact && artifact.locked) {
      issues.push({ file: 'acc.db', message: `${label} turns off a locked rule. Remove it with: acc ${item.kind} inherit ${item.artifactId}${where}` });
    }
  }
  return issues;
}
