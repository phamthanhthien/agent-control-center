import { describe, expect, it } from 'vitest';
import { artifactRows, pageSwitchData, tableKeyOf, type SwitchCatalog } from '@acc/cli';
import { shapeSwitchData } from './switches';

const catalog: SwitchCatalog = {
  rules: [
    { id: 'shared-rule', title: 'Shared', locked: false, enabled: true, tags: [], sourcePath: 'registry/rules/base/shared-rule.md' },
    { id: 'repo-rule', title: 'Repo rule', locked: false, enabled: true, tags: [], sourcePath: 'registry/project/alpha/repo-rule.md', workspaceId: 'alpha' },
  ],
  skills: [
    { id: 'daily-report', description: 'Daily', enabled: true, tags: [], sourcePath: 'registry/skills/daily-report/SKILL.md' },
    {
      id: 'speckit-plan',
      description: 'Plan',
      enabled: true,
      tags: ['speckit', 'core'],
      sourcePath: '.cursor/skills/speckit-plan/SKILL.md',
      speckit: { workspaces: ['alpha'] },
    },
  ],
  workspaces: [
    { id: 'alpha', path: '/a' },
    { id: 'beta', path: '/b' },
  ],
};

const speckit = {
  skills: [{ workspaceId: 'alpha', name: 'speckit-plan', source: 'core', version: '1.0.14' }],
  installs: [{ workspaceId: 'alpha', version: '1.0.14', integrations: ['cursor-agent'] }],
  targets: ['cursor', 'kiro'],
  contentMode: 'hybrid',
};

describe('shapeSwitchData', () => {
  const data = shapeSwitchData(catalog, [], { rules: {}, skills: {} }, speckit);

  it('groups a project rule under its workspace and gives it a repo-only row', () => {
    const rule = data.rules.find((item) => item.id === 'repo-rule');
    expect(rule?.group).toEqual({ kind: 'workspace', id: 'alpha' });
    expect(rule?.workspaces.map((item) => item.id)).toEqual(['alpha']);
    expect(data.tables[rule?.tableKey ?? '']?.inherit.inherit.on).toBe(true);
    expect(data.rules.find((item) => item.id === 'shared-rule')?.workspaces).toHaveLength(2);
  });

  it('describes a Spec Kit skill by source, version and how each tool receives it', () => {
    const skill = data.skills.find((item) => item.id === 'speckit-plan');
    expect(skill?.speckit).toEqual({
      source: 'core',
      repos: [{ id: 'alpha', version: '1.0.14' }],
    });
    // How each tool receives it is stated once per repo, not once per skill.
    expect(data.speckit.delivery).toEqual({
      alpha: [
        { tool: 'cursor', how: 'native (Spec Kit)' },
        { tool: 'kiro', how: 'native (ACC)' },
      ],
    });
    expect(skill?.workspaces.map((item) => item.id)).toEqual(['alpha']);
    expect(data.skills.find((item) => item.id === 'daily-report')?.speckit).toBeUndefined();
  });

  it('reports which repos have Spec Kit', () => {
    expect(data.speckit.repos).toEqual([
      { id: 'alpha', installed: true, version: '1.0.14', integrations: ['cursor-agent'], skills: 1 },
      { id: 'beta', installed: false, version: null, integrations: [], skills: 0 },
    ]);
    expect(data.speckit.extensions).toEqual([]);
  });

  it('pools the result tables: one per kind of artifact, equal to what every row would carry', () => {
    const rows = [...artifactRows('rule', catalog, []), ...artifactRows('skill', catalog, [])];
    expect(Object.keys(data.tables).length).toBeLessThan(rows.length);
    for (const row of rows) expect(data.tables[tableKeyOf(row)]).toEqual(row.table);
    const slim = [...data.rules, ...data.skills];
    for (const row of slim) {
      expect(row).not.toHaveProperty('table');
      expect(row).not.toHaveProperty('state');
      for (const workspace of row.workspaces) expect(workspace).not.toHaveProperty('state');
    }
  });

  it('pages the skills and keeps the totals', () => {
    const page = pageSwitchData({ ...data, history: [] }, 1, 1);
    expect(page.skills.map((item) => item.id)).toEqual(['speckit-plan']);
    expect(page.skillsTotal).toBe(2);
    expect(page.skillsOffset).toBe(1);
    expect(page.rules).toHaveLength(2);
    expect(pageSwitchData({ ...data, history: [] }, 5, 10).skills).toEqual([]);
  });
});
