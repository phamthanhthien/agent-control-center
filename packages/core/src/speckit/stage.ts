import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const SPEC_STAGES = ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge', 'done'] as const;

export type SpecStage = (typeof SPEC_STAGES)[number];

/** Artifacts ACC reports, in display order. Directories carry a trailing slash. */
export const SPEC_ARTIFACTS = ['spec.md', 'plan.md', 'research.md', 'data-model.md', 'quickstart.md', 'tasks.md', 'contracts/', 'checklists/'] as const;

/** One feature under `specs/`. Maps onto the `spec_features` row of spec §8.1. */
export interface SpecFeature {
  /** Directory name under `specs/` (`spec_features.feature_id`). */
  featureId: string;
  /** Title from the spec.md H1, or the directory name. */
  name: string;
  stage: SpecStage;
  tasksTotal: number;
  tasksDone: number;
  /** Present artifacts (`spec_features.artifacts_json`). */
  artifacts: string[];
  /** ISO timestamp of the newest file mtime in the feature folder (`updated_at`). */
  updatedAt: string;
}

/** Shape of a `spec_features` row, minus `last_session_id` (owned by the DB worker). */
export interface SpecFeatureRow {
  workspaceId: string;
  featureId: string;
  stage: SpecStage;
  tasksTotal: number;
  tasksDone: number;
  artifactsJson: string;
  updatedAt: string;
}

export function toSpecFeatureRow(workspaceId: string, feature: SpecFeature): SpecFeatureRow {
  return {
    workspaceId,
    featureId: feature.featureId,
    stage: feature.stage,
    tasksTotal: feature.tasksTotal,
    tasksDone: feature.tasksDone,
    artifactsJson: JSON.stringify(feature.artifacts),
    updatedAt: feature.updatedAt,
  };
}

export interface TaskCounts {
  total: number;
  done: number;
  /** Task counts of each `## Phase N: Convergence` section, in file order. */
  convergence: { total: number; done: number }[];
}

const TASK_LINE = /^\s*[-*]\s+\[([ xX])\]/;
const FENCE = /^\s*(```|~~~)/;
const CONVERGENCE_HEADING = /^##\s+Phase\s+\d+\s*:\s*Convergence\b/i;
const ANY_H2 = /^##\s+/;
const CLARIFICATIONS_HEADING = /^#{2,3}\s+Clarifications?\b/im;

/** Counts `- [ ]` / `- [x]` lines of tasks.md only; fenced code is ignored. */
export function parseTasks(markdown: string): TaskCounts {
  const counts: TaskCounts = { total: 0, done: 0, convergence: [] };
  let inFence = false;
  let current: { total: number; done: number } | undefined;
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (CONVERGENCE_HEADING.test(line)) {
      current = { total: 0, done: 0 };
      counts.convergence.push(current);
      continue;
    }
    if (ANY_H2.test(line)) {
      current = undefined;
      continue;
    }
    const match = TASK_LINE.exec(line);
    if (!match) continue;
    const done = match[1] !== ' ';
    counts.total += 1;
    if (done) counts.done += 1;
    if (current) {
      current.total += 1;
      if (done) current.done += 1;
    }
  }
  return counts;
}

export interface StageInput {
  hasSpec: boolean;
  hasPlan: boolean;
  hasTasks: boolean;
  specHasClarifications: boolean;
  tasks: TaskCounts;
}

/**
 * Spec §13. The furthest stage whose condition holds wins:
 * done > converge > implement > tasks > plan > clarify > specify.
 * - implement: at least one task ticked, not all ticked, no Convergence section.
 * - converge: a Convergence section exists and the feature is not done.
 * - done: all tasks ticked (total > 0), a Convergence section exists, and the last
 *   one added no tasks. All ticked without any Convergence section stays `implement`
 *   because /speckit-converge has not run yet.
 * Returns undefined when there is no spec/plan/tasks to place.
 */
export function inferStage(input: StageInput): SpecStage | undefined {
  const { tasks } = input;
  if (input.hasTasks && tasks.total > 0) {
    const allDone = tasks.done === tasks.total;
    const last = tasks.convergence[tasks.convergence.length - 1];
    if (last) {
      return allDone && last.total === 0 ? 'done' : 'converge';
    }
    if (tasks.done > 0) return 'implement';
    return 'tasks';
  }
  if (input.hasTasks) {
    // tasks.md without any task line: a Convergence section still counts.
    return tasks.convergence.length > 0 ? 'converge' : 'tasks';
  }
  if (input.hasPlan) return 'plan';
  if (input.hasSpec) return input.specHasClarifications ? 'clarify' : 'specify';
  return undefined;
}

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function newestMtimeMs(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const mtime = entry.isDirectory() ? newestMtimeMs(path) : statSync(path).mtimeMs;
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

function featureName(spec: string, fallback: string): string {
  const h1 = /^#\s+(.+?)\s*$/m.exec(spec.replace(/\r\n?/g, '\n'));
  if (!h1?.[1]) return fallback;
  const title = h1[1].replace(/^Feature Specification:\s*/i, '').trim();
  return title || fallback;
}

/** Parses one `specs/<featureId>` directory. Returns undefined when it has no Spec Kit artifact. */
export function parseSpecFeature(featureDir: string, featureId: string): SpecFeature | undefined {
  const artifacts = SPEC_ARTIFACTS.filter((name) => {
    const path = join(/* turbopackIgnore: true */ featureDir, name);
    if (!existsSync(/* turbopackIgnore: true */ path)) return false;
    return name.endsWith('/') ? statSync(/* turbopackIgnore: true */ path).isDirectory() : statSync(/* turbopackIgnore: true */ path).isFile();
  });
  if (artifacts.length === 0) return undefined;

  const has = (name: (typeof SPEC_ARTIFACTS)[number]): boolean => artifacts.includes(name);
  const spec = has('spec.md') ? readText(join(featureDir, 'spec.md')) : '';
  const tasks = has('tasks.md') ? parseTasks(readText(join(featureDir, 'tasks.md'))) : { total: 0, done: 0, convergence: [] };

  const stage = inferStage({
    hasSpec: has('spec.md'),
    hasPlan: has('plan.md'),
    hasTasks: has('tasks.md'),
    specHasClarifications: CLARIFICATIONS_HEADING.test(spec),
    tasks,
  });
  if (!stage) return undefined;

  return {
    featureId,
    name: featureName(spec, featureId),
    stage,
    tasksTotal: tasks.total,
    tasksDone: tasks.done,
    artifacts: [...artifacts],
    updatedAt: new Date(newestMtimeMs(featureDir)).toISOString(),
  };
}

/** Reads `<workspaceRoot>/specs/*` and returns features sorted by featureId. Pure read, no writes. */
export function readSpecFeatures(workspaceRoot: string): SpecFeature[] {
  const specsDir = join(workspaceRoot, 'specs');
  if (!existsSync(specsDir) || !statSync(specsDir).isDirectory()) return [];
  const features: SpecFeature[] = [];
  for (const entry of readdirSync(specsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const feature = parseSpecFeature(join(specsDir, entry.name), entry.name);
    if (feature) features.push(feature);
  }
  return features.sort((a, b) => a.featureId.localeCompare(b.featureId));
}
