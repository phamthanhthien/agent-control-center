import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classifyDisk, contentHash, lintRegistry, loadConfig, loadRegistry, parseRule, updateExcludeBlock } from './index.js';

const ruleSource = `---
id: line-endings
title: Write files with LF
description: Normalize newlines before hashing.
activation: always
critical: true
locked: true
tags: [git]
---
Always write LF.
`;

describe('parseRule', () => {
  it('reads activation, locked and critical flags', () => {
    const rule = parseRule(ruleSource, 'registry/rules/base/line-endings.md');
    expect(rule.activation).toBe('always');
    expect(rule.critical).toBe(true);
    expect(rule.locked).toBe(true);
    expect(rule.body).toBe('Always write LF.\n');
  });

  it('rejects auto rules without a description', () => {
    expect(() =>
      parseRule(
        `---
id: vague
title: Vague
activation: auto
---
body
`,
        'registry/rules/vague.md'
      )
    ).toThrow(/description/);
  });

  it('hashes after normalizing CRLF', () => {
    expect(contentHash('a\r\nb')).toBe(contentHash('a\nb'));
  });
});

describe('loadRegistry and config', () => {
  it('loads rules from registry/ and parses acc.config.yaml', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'acc-core-'));
    mkdirSync(path.join(root, 'registry/rules/base'), { recursive: true });
    writeFileSync(path.join(root, 'registry/rules/base/line-endings.md'), ruleSource);
    writeFileSync(
      path.join(root, 'acc.config.yaml'),
      `schemaVersion: 1
rulesVersion: 0.0.1
owner: me
source: { type: local, path: . }
defaults: { delivery: local, scope: workspace, contentMode: hybrid }
targets:
  - { id: cursor, use: builtin:cursor, enabled: true }
`
    );
    expect(loadRegistry(root).rules.map((rule) => rule.id)).toEqual(['line-endings']);
    expect(loadConfig(path.join(root, 'acc.config.yaml')).rulesVersion).toBe('0.0.1');
  });
});

describe('lintRegistry', () => {
  it('reports duplicate ids and broken references', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'acc-lint-'));
    mkdirSync(path.join(root, 'registry/rules/a'), { recursive: true });
    mkdirSync(path.join(root, 'registry/rules/b'), { recursive: true });
    const body = `---
id: same-id
title: One
activation: always
---
See {{ref "registry/missing.md"}}.
`;
    writeFileSync(path.join(root, 'registry/rules/a/one.md'), body);
    writeFileSync(path.join(root, 'registry/rules/b/two.md'), body);
    const messages = lintRegistry(root)
      .map((issue) => issue.message)
      .join('\n');
    expect(messages).toContain('duplicate id');
    expect(messages).toContain('broken reference');
  });
});

describe('drift and exclude', () => {
  it('classifies matching and changed files', () => {
    const hash = contentHash('same\n');
    expect(classifyDisk(hash, 'same\n')).toBe('managed');
    expect(classifyDisk(hash, 'edited\n')).toBe('drift');
    expect(classifyDisk(hash, null)).toBe('missing');
  });

  it('replaces only the managed exclude block', () => {
    const next = updateExcludeBlock('node_modules\n\n# >>> agent-control-center\nold\n# <<< agent-control-center\n', ['.cursor/rules/acc/a.mdc']);
    expect(next).toContain('node_modules');
    expect(next).toContain('.cursor/rules/acc/a.mdc');
    expect(next).not.toContain('\nold\n');
  });
});
