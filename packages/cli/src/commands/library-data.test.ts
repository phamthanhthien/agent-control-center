import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rawFrontmatter, readRuleDetailCore, readSkillDetailCore, roleOf } from './library-data.js';

describe('library detail helpers', () => {
  it('takes the raw frontmatter, CRLF included', () => {
    expect(rawFrontmatter('---\r\nid: a\r\ntitle: A\r\n---\r\nbody')).toBe('id: a\ntitle: A');
    expect(rawFrontmatter('no frontmatter')).toBe('');
  });

  it('names the role of a skill file by its folder', () => {
    expect(roleOf('SKILL.md')).toBe('instructions');
    expect(roleOf('templates/a.md')).toBe('template');
    expect(roleOf('scripts/run.sh')).toBe('script');
    expect(roleOf('references/x.md')).toBe('reference');
    expect(roleOf('logo.png')).toBe('asset');
  });
});

describe('rule and skill detail from a registry', () => {
  let root = '';
  const previous = process.env.ACC_ROOT;
  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'acc-library-'));
    process.env.ACC_ROOT = root;
    writeFileSync(
      path.join(root, 'acc.config.yaml'),
      'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local, path: . }\ntargets:\n  - { id: kiro, use: builtin:kiro, enabled: true }\n  - { id: cursor, use: builtin:cursor, enabled: false }\n'
    );
    mkdirSync(path.join(root, 'registry', 'rules'), { recursive: true });
    writeFileSync(path.join(root, 'registry', 'rules', 'demo-rule.md'), '---\nid: demo-rule\ntitle: Demo rule\nactivation: always\n---\nKeep it short.\n');
    mkdirSync(path.join(root, 'registry', 'skills', 'demo-skill', 'scripts'), { recursive: true });
    writeFileSync(path.join(root, 'registry', 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo\n---\nDo the demo.\n');
    writeFileSync(path.join(root, 'registry', 'skills', 'demo-skill', 'scripts', 'run.sh'), 'echo hi\n');
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.ACC_ROOT;
    else process.env.ACC_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  });

  it('reads a rule with its raw frontmatter and the enabled targets it renders for', () => {
    const rule = readRuleDetailCore('demo-rule', root);
    expect(rule).toMatchObject({ id: 'demo-rule', title: 'Demo rule', activation: 'always', body: 'Keep it short.', applied: ['kiro'] });
    expect(rule?.frontmatter).toContain('id: demo-rule');
    expect(rule?.path).toBe('registry/rules/demo-rule.md');
    expect(readRuleDetailCore('missing', root)).toBeNull();
  });

  it('reads a skill body and file list on demand, SKILL.md first', () => {
    const skill = readSkillDetailCore('demo-skill', root);
    expect(skill?.body).toBe('Do the demo.');
    expect(skill?.files.map((file) => [file.path, file.role])).toEqual([
      ['SKILL.md', 'instructions'],
      ['scripts/run.sh', 'script'],
    ]);
    expect(skill?.totalBytes).toBeGreaterThan(0);
    expect(readSkillDetailCore('missing', root)).toBeNull();
  });
});
