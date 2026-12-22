import type { AuditRow, AuditView, Suggestion } from '@acc/server-client/browser';
import { describe, expect, it } from 'vitest';
import {
  VERDICTS,
  VERDICT_CHIP,
  byVerdict,
  canLoadOnDemand,
  canShorten,
  dismissCommand,
  handoffBranch,
  handoffPrompt,
  handoffSuggestion,
  onDemandCommand,
  removedDiff,
  sessionHref,
  splitDismissed,
} from './audit';

const row = (over: Partial<AuditRow> = {}): AuditRow => ({
  statementId: 'style#0123456789',
  ruleId: 'style',
  workspaceId: 'alpha',
  text: 'No console.log.',
  verdict: 'enforced',
  suggestions: [],
  basis: [],
  corrections: 0,
  source: 'catalog',
  confidence: 1,
  status: 'open',
  ...over,
});

const view = (over: Partial<AuditView> = {}): AuditView => ({
  workspace: 'alpha',
  workspaces: ['alpha'],
  findings: [row()],
  summary: { total: 1, byVerdict: { enforced: 1, enforceable: 0, partly: 0, prose: 0, conflict: 0 }, enforcedTokens: 4 },
  checkedAt: null,
  stored: true,
  projectRules: [],
  onDemand: [],
  ...over,
});

const suggestion: Suggestion = {
  kind: 'lint',
  title: '@typescript-eslint/no-explicit-any: error',
  file: 'eslint.config.mjs',
  snippet: "'@typescript-eslint/no-explicit-any': 'error',",
  verify: 'pnpm lint',
  needs: ['typescript-eslint'],
};

describe('verdict chips', () => {
  it('give every verdict a status color and an icon of its own', () => {
    expect([...VERDICTS].sort()).toEqual(Object.keys(VERDICT_CHIP).sort());
    expect(new Set(Object.values(VERDICT_CHIP).map((chip) => chip.kind)).size).toBe(5);
    expect(new Set(Object.values(VERDICT_CHIP).map((chip) => chip.icon)).size).toBe(5);
    expect(VERDICT_CHIP.conflict.kind).toBe('error');
    expect(VERDICT_CHIP.enforced.kind).toBe('synced');
  });
});

describe('CLI twins of the actions', () => {
  it('writes the dismiss command with the workspace only when there is one', () => {
    expect(dismissCommand('style#0123456789', 'alpha')).toBe('acc rules audit dismiss style#0123456789 --workspace alpha');
    expect(dismissCommand('style#0123456789', null)).toBe('acc rules audit dismiss style#0123456789');
  });

  it('writes the on-demand command', () => {
    expect(onDemandCommand('line-endings', 'alpha')).toBe('acc budget on-demand rule line-endings --workspace alpha');
  });
});

describe('filtering findings', () => {
  const all = [row(), row({ statementId: 'a#1', status: 'dismissed' }), row({ statementId: 'b#2', verdict: 'prose' })];

  it('lists dismissed findings apart from the rest', () => {
    const { shown, dismissed } = splitDismissed(all);
    expect(shown.map((item) => item.statementId)).toEqual(['style#0123456789', 'b#2']);
    expect(dismissed.map((item) => item.statementId)).toEqual(['a#1']);
  });

  it('narrows by verdict, or not at all', () => {
    expect(byVerdict(all, 'prose').map((item) => item.statementId)).toEqual(['b#2']);
    expect(byVerdict(all, null)).toHaveLength(3);
  });
});

describe('canShorten', () => {
  it('needs an enforced statement of a project rule in a workspace view', () => {
    expect(canShorten(view({ projectRules: ['style'] }), row())).toBe(true);
    expect(canShorten(view({ projectRules: [] }), row())).toBe(false);
    expect(canShorten(view({ projectRules: ['style'], workspace: null }), row())).toBe(false);
    expect(canShorten(view({ projectRules: ['style'] }), row({ verdict: 'enforceable' }))).toBe(false);
    expect(canShorten(view({ projectRules: ['style'] }), row({ status: 'dismissed' }))).toBe(false);
  });
});

describe('canLoadOnDemand', () => {
  it('needs every statement of the rule enforced, a workspace, and a rule that is not on demand already', () => {
    const two = [row(), row({ statementId: 'style#2', text: 'No debugger.' })];
    expect(canLoadOnDemand(view({ findings: two }), 'style')).toBe(true);
    expect(canLoadOnDemand(view({ findings: [...two, row({ statementId: 'style#3', verdict: 'prose' })] }), 'style')).toBe(false);
    expect(canLoadOnDemand(view({ findings: two, workspace: null }), 'style')).toBe(false);
    expect(canLoadOnDemand(view({ findings: two, onDemand: ['style'] }), 'style')).toBe(false);
    expect(canLoadOnDemand(view({ findings: two }), 'other')).toBe(false);
  });
});

describe('handoffPrompt', () => {
  it('names the file, the snippet, the packages and the command to verify', () => {
    const prompt = handoffPrompt(row({ ruleId: 'style', text: 'Never use any.', verdict: 'enforceable' }), suggestion);
    expect(prompt).toContain('Rule: style');
    expect(prompt).toContain('Statement: Never use any.');
    expect(prompt).toContain('File: eslint.config.mjs');
    expect(prompt).toContain(suggestion.snippet);
    expect(prompt).toContain('Packages it needs: typescript-eslint');
    expect(prompt).toContain('Then run `pnpm lint` and report the result.');
    expect(prompt).toContain('Change only eslint.config.mjs and the package manifest');
  });

  it('leaves out the packages and the verify command when the suggestion has none', () => {
    const prompt = handoffPrompt(row(), { kind: 'git', title: 'eol=lf', file: '.gitattributes', snippet: '* text=auto eol=lf' });
    expect(prompt).not.toContain('Packages it needs');
    expect(prompt).toContain('Then run the repo checks');
    expect(prompt).toContain('Change only .gitattributes. Do not edit the rule text.');
  });

  it('hands over the first suggestion that has a file and a snippet', () => {
    expect(handoffSuggestion(row({ suggestions: [{ ...suggestion, file: ' ' }, suggestion] }))).toBe(suggestion);
    expect(handoffSuggestion(row({ suggestions: [{ ...suggestion, snippet: '' }] }))).toBeNull();
    expect(handoffSuggestion(row())).toBeNull();
  });
});

describe('handoffBranch', () => {
  it('builds a git-safe branch from the rule and the statement hash', () => {
    expect(handoffBranch(row())).toBe('acc/audit-style-0123456789');
    expect(handoffBranch(row({ ruleId: 'Line Endings_v2', statementId: 'Line Endings_v2#ABCDEF0123' }))).toBe('acc/audit-line-endings-v2-abcdef0123');
    expect(handoffBranch(row({ ruleId: '---', statementId: '---' }))).toBe('acc/audit-rule');
  });
});

describe('corrections and diffs', () => {
  it('links the session of a correction, encoded, or nothing', () => {
    expect(sessionHref({ sessionId: '01ABC' })).toBe('/sessions/01ABC');
    expect(sessionHref({ sessionId: 'a/b' })).toBe('/sessions/a%2Fb');
    expect(sessionHref({ sessionId: null })).toBeNull();
  });

  it('numbers the removed lines from where the cut starts', () => {
    expect(removedDiff(['- One.', '  more'], 9)).toEqual([
      { line: 9, text: '- - One.' },
      { line: 10, text: '-   more' },
    ]);
  });
});
