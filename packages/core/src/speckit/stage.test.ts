import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { inferStage, parseTasks, readSpecFeatures, toSpecFeatureRow, type SpecFeature } from './index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'workspace');
const features = readSpecFeatures(root);
const byId = (id: string): SpecFeature => {
  const found = features.find((f) => f.featureId === id);
  if (!found) throw new Error(`missing fixture ${id}`);
  return found;
};

describe('readSpecFeatures', () => {
  it('skips folders without Spec Kit artifacts and sorts by id', () => {
    expect(features.map((f) => f.featureId)).toEqual([
      '001-specify',
      '002-clarify',
      '003-plan',
      '004-tasks',
      '005-implement',
      '006-converge',
      '007-done',
      '008-checklist-only-done-lines',
    ]);
  });

  it('returns [] when specs/ is missing', () => {
    expect(readSpecFeatures(join(root, 'nope'))).toEqual([]);
  });

  it.each([
    ['001-specify', 'specify'],
    ['002-clarify', 'clarify'],
    ['003-plan', 'plan'],
    ['004-tasks', 'tasks'],
    ['005-implement', 'implement'],
    ['006-converge', 'converge'],
    ['007-done', 'done'],
  ])('%s is at stage %s', (id, stage) => {
    expect(byId(id).stage).toBe(stage);
  });

  it('reads the name from the spec.md heading', () => {
    expect(byId('001-specify').name).toBe('Login page');
  });

  it('counts tasks, ignoring fenced code', () => {
    expect(byId('005-implement')).toMatchObject({ tasksDone: 2, tasksTotal: 3 });
    expect(byId('006-converge')).toMatchObject({ tasksDone: 3, tasksTotal: 4 });
    expect(byId('007-done')).toMatchObject({ tasksDone: 3, tasksTotal: 3 });
  });

  it('does not count checklists as tasks', () => {
    expect(byId('004-tasks')).toMatchObject({ stage: 'tasks', tasksDone: 0, tasksTotal: 2 });
    expect(byId('008-checklist-only-done-lines')).toMatchObject({
      stage: 'tasks',
      tasksDone: 0,
      tasksTotal: 1,
    });
  });

  it('lists artifacts in canonical order', () => {
    expect(byId('003-plan').artifacts).toEqual(['spec.md', 'plan.md', 'research.md', 'contracts/']);
    expect(byId('004-tasks').artifacts).toEqual(['spec.md', 'plan.md', 'tasks.md', 'checklists/']);
  });

  it('reports an ISO updatedAt', () => {
    expect(new Date(byId('001-specify').updatedAt).toISOString()).toBe(byId('001-specify').updatedAt);
  });
});

describe('inferStage', () => {
  const base = {
    hasSpec: true,
    hasPlan: false,
    hasTasks: false,
    specHasClarifications: false,
    tasks: { total: 0, done: 0, convergence: [] },
  };

  it('keeps all-ticked without convergence at implement', () => {
    expect(inferStage({ ...base, hasTasks: true, tasks: { total: 2, done: 2, convergence: [] } })).toBe('implement');
  });

  it('is converge when the last convergence added tasks, even if all ticked', () => {
    expect(
      inferStage({
        ...base,
        hasTasks: true,
        tasks: { total: 2, done: 2, convergence: [{ total: 1, done: 1 }] },
      })
    ).toBe('converge');
  });

  it('returns undefined with nothing to place', () => {
    expect(inferStage({ ...base, hasSpec: false })).toBeUndefined();
  });
});

describe('parseTasks', () => {
  it('accepts [x] and [X], handles CRLF and nested tasks', () => {
    const md = '- [x] a\r\n  - [X] b\r\n- [ ] c\r\n';
    expect(parseTasks(md)).toMatchObject({ total: 3, done: 2 });
  });
});

describe('toSpecFeatureRow', () => {
  it('serialises artifacts as JSON', () => {
    expect(toSpecFeatureRow('ws', byId('003-plan'))).toMatchObject({
      workspaceId: 'ws',
      featureId: '003-plan',
      artifactsJson: '["spec.md","plan.md","research.md","contracts/"]',
    });
  });
});
