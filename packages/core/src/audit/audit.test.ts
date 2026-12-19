import { describe, expect, it } from 'vitest';
import type { RepoFacts } from '../registry/scan.js';
import { auditRules, rankFindings, summarizeFindings, type AuditRule } from './audit.js';
import { factsHash } from './facts.js';
import { splitStatements } from './statements.js';

const NOW = Date.parse('2026-12-19T00:00:00.000Z');
const DAY = 86_400_000;

function facts(over: Partial<RepoFacts> = {}): RepoFacts {
  return {
    schema: 1,
    workspaceId: 'app',
    packageManager: null,
    monorepo: null,
    root: { name: 'app', frameworks: [], tooling: [], scripts: {} },
    packages: [],
    tsconfigs: [],
    prettier: { files: [], options: {} },
    eslint: { files: ['.eslintrc.json'], options: { rules: ['no-console'] } },
    gitattributes: [],
    layout: [],
    existingGuidance: [],
    specKit: { present: false, constitutionHeadings: [] },
    ...over,
  };
}

const RULES: AuditRule[] = [
  { id: 'style', body: '- Be kind in reviews.\n- No console.log.\n- Never use any.\n' },
  { id: 'git', body: '- Use pnpm.\n' },
  { id: 'long-prose', body: `${'Explain the reasoning behind every design decision in detail. '.repeat(20)}\n` },
];

const idOf = (ruleId: string, text: string): string => {
  const found = splitStatements(ruleId, RULES.find((rule) => rule.id === ruleId)!.body).find((item) => item.text === text);
  if (!found) throw new Error(`no statement ${text}`);
  return found.id;
};

describe('auditRules', () => {
  it('returns a finding per statement with the catalog verdict and the workspace', () => {
    const findings = auditRules({ rules: RULES, facts: facts(), workspaceId: 'app', now: NOW });
    expect(findings).toHaveLength(5);
    const byText = Object.fromEntries(findings.map((item) => [item.text, item]));
    expect(byText['No console.log.']).toMatchObject({ verdict: 'enforced', ruleId: 'style', workspaceId: 'app', source: 'catalog', corrections: 0 });
    expect(byText['Never use any.']?.verdict).toBe('enforceable');
    expect(byText['Use pnpm.']?.verdict).toBe('enforceable');
    expect(byText['Be kind in reviews.']).toMatchObject({ verdict: 'prose', confidence: 0, suggestions: [] });
  });

  it('ranks enforceable, then partly, enforced and prose, with the costlier rule first among equals', () => {
    const findings = auditRules({ rules: RULES, facts: facts(), workspaceId: 'app', now: NOW });
    expect(findings.map((item) => item.verdict)).toEqual(['enforceable', 'enforceable', 'enforced', 'prose', 'prose']);
    // The two prose statements: the long rule costs more tokens than the short one.
    expect(findings.slice(3).map((item) => item.ruleId)).toEqual(['long-prose', 'style']);
    // The two enforceable statements are in rules of different cost: `style` is longer than `git`.
    expect(findings.slice(0, 2).map((item) => item.ruleId)).toEqual(['style', 'git']);
  });

  it('puts conflicts first, whatever else ranks higher', () => {
    const findings = auditRules({
      rules: RULES,
      facts: facts({ packageManager: 'yarn@4.0.0' }),
      workspaceId: 'app',
      now: NOW,
      corrections: [{ ruleId: 'style', statementId: idOf('style', 'Never use any.'), createdAt: new Date(NOW - DAY).toISOString() }],
    });
    expect(findings[0]).toMatchObject({ verdict: 'conflict', text: 'Use pnpm.' });
    expect(findings[1]).toMatchObject({ text: 'Never use any.', corrections: 1 });
  });

  it('ranks by corrections in the last 30 days: older ones and rule-level ones do not count', () => {
    const early = idOf('style', 'No console.log.');
    const any = idOf('style', 'Never use any.');
    const findings = auditRules({
      rules: RULES,
      facts: facts(),
      workspaceId: 'app',
      now: NOW,
      corrections: [
        { ruleId: 'style', statementId: early, createdAt: new Date(NOW - 2 * DAY).toISOString() },
        { ruleId: 'style', statementId: early, createdAt: new Date(NOW - 29 * DAY).toISOString() },
        { ruleId: 'style', statementId: any, createdAt: new Date(NOW - 31 * DAY).toISOString() },
        { ruleId: 'style', statementId: null, createdAt: new Date(NOW - DAY).toISOString() },
        { ruleId: 'style', statementId: any, createdAt: 'not a date' },
      ],
    });
    expect(findings[0]).toMatchObject({ text: 'No console.log.', verdict: 'enforced', corrections: 2 });
    expect(findings.find((item) => item.text === 'Never use any.')?.corrections).toBe(0);
  });

  it('has no repo facts for the global audit: verdicts are enforceable or prose', () => {
    const findings = auditRules({ rules: RULES, facts: null, workspaceId: null, now: NOW });
    expect(new Set(findings.map((item) => item.verdict))).toEqual(new Set(['enforceable', 'prose']));
    expect(findings.every((item) => item.workspaceId === null)).toBe(true);
  });

  it('is empty for no rules and for a rule with no statements, and uses a given estimator for the cost', () => {
    expect(auditRules({ rules: [], facts: null, workspaceId: null })).toEqual([]);
    expect(auditRules({ rules: [{ id: 'empty', body: '# Heading only\n' }], facts: null, workspaceId: null })).toEqual([]);
    const findings = auditRules({
      rules: [
        { id: 'a', body: 'Be kind.' },
        { id: 'b', body: 'Be brave.' },
      ],
      facts: null,
      workspaceId: null,
      estimator: { id: 'test', estimate: (text) => (text.includes('brave') ? 10 : 1) },
    });
    expect(findings.map((item) => item.ruleId)).toEqual(['b', 'a']);
  });
});

describe('rankFindings', () => {
  it('orders findings read back from storage like a fresh audit, without touching the input', () => {
    const fresh = auditRules({ rules: RULES, facts: facts({ packageManager: 'yarn@4.0.0' }), workspaceId: 'app', now: NOW });
    const shuffled = [...fresh].reverse();
    const ranked = rankFindings(shuffled);
    expect(ranked.map((item) => item.verdict)).toEqual(fresh.map((item) => item.verdict));
    expect(ranked[0]?.verdict).toBe('conflict');
    expect(shuffled[0]).toBe(fresh[fresh.length - 1]);
  });

  it('uses the rule cost when it is given and falls back to the statement id', () => {
    const findings = auditRules({
      rules: [
        { id: 'a', body: 'Be kind.' },
        { id: 'b', body: 'Be brave.' },
      ],
      facts: null,
      workspaceId: null,
    });
    expect(rankFindings(findings, new Map([['b', 9]])).map((item) => item.ruleId)).toEqual(['b', 'a']);
    const plain = rankFindings(findings).map((item) => item.statementId);
    expect(plain).toEqual([...plain].sort());
  });
});
describe('summarizeFindings', () => {
  it('counts per verdict and the tokens of enforced statements', () => {
    const findings = auditRules({ rules: RULES, facts: facts(), workspaceId: 'app', now: NOW });
    const summary = summarizeFindings(findings, { id: 'one', estimate: () => 5 });
    expect(summary).toEqual({ total: 5, byVerdict: { conflict: 0, enforceable: 2, partly: 0, enforced: 1, prose: 2 }, enforcedTokens: 5 });
  });
});

describe('factsHash', () => {
  it('is stable across key order, differs when a fact changes, and has a value for no facts', () => {
    const a = facts();
    const b = { ...facts(), workspaceId: 'app' } as RepoFacts;
    const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(a).reverse()))) as RepoFacts;
    expect(factsHash(a)).toBe(factsHash(b));
    expect(factsHash(reordered)).toBe(factsHash(a));
    expect(factsHash(facts({ gitattributes: ['* text=auto eol=lf'] }))).not.toBe(factsHash(a));
    expect(factsHash(null)).toMatch(/^[0-9a-f]{16}$/);
    expect(factsHash(null)).not.toBe(factsHash(a));
  });
});
