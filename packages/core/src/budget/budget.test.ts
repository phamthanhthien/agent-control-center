import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THRESHOLDS,
  evaluateBudget,
  heuristicEstimator,
  levelOf,
  summarizeAgent,
  withEstimator,
  type BudgetItem,
  type TokenEstimator,
} from './index.js';

const item = (over: Partial<BudgetItem> & Pick<BudgetItem, 'part' | 'tokens'>): BudgetItem => ({
  kind: 'rule',
  id: `${over.part}-${over.tokens}`,
  name: 'x',
  movable: false,
  ...over,
});

describe('heuristicEstimator', () => {
  const count = (text: string): number => heuristicEstimator.estimate(text);

  it('counts nothing for empty and whitespace-only text', () => {
    expect(count('')).toBe(0);
    expect(count('  \n\t ')).toBe(0);
  });

  it('counts a short word as one token and splits long words about every 4 characters', () => {
    expect(count('cat')).toBe(1);
    expect(count('abcd')).toBe(1);
    expect(count('abcde')).toBe(2);
    expect(count('internationalization')).toBe(5);
  });

  it('counts digit runs by 3 and each punctuation mark as one', () => {
    expect(count('12345')).toBe(2);
    expect(count('a.b')).toBe(3);
    expect(count('{"a":1}')).toBe(7);
  });

  it('counts every non-ASCII letter as one token (Vietnamese diacritics)', () => {
    expect(count('ế')).toBe(1);
    expect(count('Tiếng Việt')).toBeGreaterThan(count('Tieng Viet'));
  });

  it('grows with the text', () => {
    const base = 'Always call get_rules before editing code. ';
    expect(count(base.repeat(4))).toBeGreaterThan(count(base.repeat(2)));
    expect(count(base.repeat(4))).toBe(count(base) * 4);
  });

  it('stays within a documented band of a plain 4-chars-per-token estimate on English prose', () => {
    const prose =
      'Before planning or editing code, call the get_rules tool with the paths you will touch and follow the result. When a task matches a workflow, call get_skill.';
    const plain = prose.length / 4;
    expect(count(prose)).toBeGreaterThan(plain * 0.75);
    expect(count(prose)).toBeLessThan(plain * 1.4);
  });

  it('can be replaced by another estimator', () => {
    const exact: TokenEstimator = { id: 'fixed', estimate: (text) => text.length };
    expect(withEstimator(exact).estimate('abcdef')).toBe(6);
    expect(withEstimator().id).toBe(heuristicEstimator.id);
  });
});

describe('summarizeAgent', () => {
  it('adds up parts and the total, and lists items by weight', () => {
    const summary = summarizeAgent('cursor', [
      item({ part: 'rules', tokens: 100, id: 'a' }),
      item({ part: 'rules', tokens: 300, id: 'b' }),
      item({ part: 'skills', tokens: 50, kind: 'skill', id: 's' }),
      item({ part: 'mcp', tokens: 700, kind: 'mcp-tools', id: 'acc' }),
    ]);
    expect(summary.parts).toEqual({ rules: 400, skills: 50, mcp: 700, memory: 0, handoff: 0 });
    expect(summary.total).toBe(1150);
    expect(summary.items.map((entry) => entry.id)).toEqual(['acc', 'b', 'a', 's']);
  });
});

describe('levelOf', () => {
  it('is ok below 80%, warn from 80%, over above the limit, and ok when the limit is off', () => {
    expect(levelOf(3999, 5000)).toBe('ok');
    expect(levelOf(4000, 5000)).toBe('warn');
    expect(levelOf(5000, 5000)).toBe('warn');
    expect(levelOf(5001, 5000)).toBe('over');
    expect(levelOf(99999, 0)).toBe('ok');
  });
});

describe('evaluateBudget', () => {
  it('warns per part and for the total with the default limits', () => {
    const summary = summarizeAgent('kiro', [
      item({ part: 'rules', tokens: 5200, id: 'big' }),
      item({ part: 'skills', tokens: 2500, kind: 'skill', id: 's' }),
      item({ part: 'mcp', tokens: 8000, kind: 'mcp-tools', id: 'acc' }),
    ]);
    const result = evaluateBudget(summary, DEFAULT_THRESHOLDS);
    expect(result.levels.rules).toBe('over');
    expect(result.levels.skills).toBe('warn');
    expect(result.levels.total).toBe('over');
    expect(result.warnings.map((warning) => warning.code)).toEqual(['rules', 'skills', 'total']);
  });

  it('is quiet when everything is small', () => {
    const summary = summarizeAgent('cursor', [item({ part: 'rules', tokens: 100 })]);
    expect(evaluateBudget(summary, DEFAULT_THRESHOLDS).warnings).toEqual([]);
  });

  it('warns when one bundle gives an agent more than the allowed number of skills', () => {
    const skills = Array.from({ length: 11 }, (_, index) => item({ part: 'skills', kind: 'skill', tokens: 10, id: `s${index}`, bundle: 'speckit:core' }));
    const other = Array.from({ length: 10 }, (_, index) => item({ part: 'skills', kind: 'skill', tokens: 10, id: `o${index}`, bundle: 'registry' }));
    const result = evaluateBudget(summarizeAgent('kiro', [...skills, ...other]), DEFAULT_THRESHOLDS);
    const bundle = result.warnings.filter((warning) => warning.code === 'bundle');
    expect(bundle).toHaveLength(1);
    expect(bundle[0]).toMatchObject({ bundle: 'speckit:core', count: 11, limit: 10 });
  });
});
