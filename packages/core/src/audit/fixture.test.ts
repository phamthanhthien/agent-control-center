import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadRegistry } from '../config/load.js';
import { scanWorkspace } from '../registry/scan.js';
import { auditRules } from './audit.js';

// This repository is the fixture of docs/design/rules-audit.md §8: the root .gitattributes already holds `* text=auto eol=lf`.
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

describe('auditing this repo', () => {
  it('marks line-endings as partly, with a test suggestion for the hashing half', () => {
    const rule = loadRegistry(REPO).rules.find((item) => item.id === 'line-endings');
    expect(rule).toBeDefined();
    const facts = scanWorkspace(REPO, 'agent-control-center');
    expect(facts.gitattributes).toContain('* text=auto eol=lf');
    const findings = auditRules({ rules: [{ id: rule!.id, body: rule!.body }], facts, workspaceId: 'agent-control-center' });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ ruleId: 'line-endings', verdict: 'partly', source: 'catalog' });
    expect(findings[0]!.suggestions.map((item) => item.kind)).toEqual(['test']);
    expect(findings[0]!.basis).toContain('gitattributes: * text=auto eol=lf');
  });
});
