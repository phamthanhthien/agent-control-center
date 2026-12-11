import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PathEscapeError } from './safe-path.js';
import { readSpeckitSkillFile } from '../speckit/skills.js';
import { vendoredSkillDir } from '../tools/index.js';

describe('paths that come from registry and manifest data', () => {
  it('vendoredSkillDir stays inside registry/tools/vendor', () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-vendor-')));
    expect(vendoredSkillDir(root, 'archify/skill')).toBe(path.join(root, 'registry', 'tools', 'vendor', 'archify', 'skill'));
    expect(() => vendoredSkillDir(root, '../../../..')).toThrow(PathEscapeError);
    expect(() => vendoredSkillDir(root, '/etc')).toThrow(PathEscapeError);
  });

  it('readSpeckitSkillFile reads a skill below the repo and returns null for a path that leaves it', () => {
    const repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-speckit-')));
    mkdirSync(path.join(repo, '.claude', 'skills', 'speckit-plan'), { recursive: true });
    writeFileSync(path.join(repo, '.claude', 'skills', 'speckit-plan', 'SKILL.md'), '---\nname: speckit-plan\ndescription: Plan\n---\nBody\n');
    writeFileSync(path.join(path.dirname(repo), 'outside.md'), '---\nname: x\n---\nsecret\n');
    const ok = readSpeckitSkillFile(repo, { name: 'speckit-plan', sourcePath: '.claude/skills/speckit-plan/SKILL.md', format: 'skill' });
    expect(ok?.body).toContain('Body');
    expect(readSpeckitSkillFile(repo, { name: 'x', sourcePath: '../outside.md', format: 'skill' })).toBeNull();
    expect(readSpeckitSkillFile(repo, { name: 'x', sourcePath: '/etc/hosts', format: 'skill' })).toBeNull();
  });
});
