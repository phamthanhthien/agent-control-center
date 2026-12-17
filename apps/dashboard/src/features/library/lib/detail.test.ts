import { describe, expect, it } from 'vitest';
import type { RuleDetailReport, SkillDetailReport } from '@acc/server-client/browser';
import { toRuleDetail, toSkillDetail } from './detail';

const skill: SkillDetailReport = {
  name: 'demo',
  description: 'Demo',
  invocation: 'auto',
  tags: ['docs'],
  scope: 'global',
  path: 'registry/skills/demo/SKILL.md',
  editorUrl: 'vscode://file/x',
  body: 'Use **this**.',
  files: [
    { path: 'SKILL.md', role: 'instructions', bytes: 10 },
    { path: 'scripts/run.sh', role: 'script', bytes: 5 },
  ],
  totalBytes: 15,
  group: 'docs',
  rulesVersion: '1.0.0',
  folder: '/x',
  delivery: [{ id: 'kiro', enabled: true, kind: 'file', where: '.kiro/skills/demo' }],
  usage: { calls: 0, lastUsed: null },
};

describe('toSkillDetail', () => {
  it('words the file roles as the web page does and flags scripts and SKILL.md', () => {
    const detail = toSkillDetail(skill);
    expect(detail.files).toEqual([
      { path: 'SKILL.md', role: 'Instructions and frontmatter', bytes: 10, script: false, always: true },
      { path: 'scripts/run.sh', role: 'Script (run by the agent)', bytes: 5, script: true, always: false },
    ]);
    expect(detail.bodyHtml).toContain('<strong>this</strong>');
    expect(detail.skill.group).toBe('docs');
  });
});

describe('toRuleDetail', () => {
  it('splits the report into the rule and the page facts, and renders the body as HTML', () => {
    const report = {
      id: 'r',
      title: 'R',
      description: null,
      activation: 'always',
      globs: [],
      tags: [],
      scope: 'workspace',
      critical: false,
      locked: false,
      priority: 1,
      owner: null,
      since: null,
      path: 'registry/rules/r.md',
      editorUrl: 'vscode://file/r',
      frontmatter: 'id: r',
      body: '- a\n- b',
      applied: ['kiro'],
      group: 'rules',
      rulesVersion: '1.0.0',
      outputs: {},
      targetRows: [],
      workspaces: [{ id: 'w', via: 'file', status: 'synced', drift: 0 }],
      receiving: 1,
      checks: [],
      history: [],
    } as unknown as RuleDetailReport;
    const detail = toRuleDetail(report);
    expect(detail.rule.bodyHtml).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(detail.receiving).toBe(1);
    expect(detail.rulesVersion).toBe('1.0.0');
    expect('body' in detail.rule).toBe(false);
  });
});
