import { describe, expect, it } from 'vitest';
import { enabledAgentIds, pickerAgents } from './agents';
import { agoUnit, fmtDur, fmtTokens, shortAgo, stripTags } from './format';

const NOW = Date.parse('2026-12-12T12:00:00.000Z');
const before = (ms: number) => new Date(NOW - ms).toISOString();

describe('format', () => {
  it('formats durations like apps/web', () => {
    expect(fmtDur(45_000)).toBe('45s');
    expect(fmtDur(24 * 60_000)).toBe('24m');
    expect(fmtDur(64 * 60_000)).toBe('1h 04m');
  });

  it('picks the relative time unit', () => {
    expect(agoUnit(null, NOW)).toBeNull();
    expect(agoUnit(before(10_000), NOW)).toEqual({ key: 'now' });
    expect(agoUnit(before(14 * 60_000), NOW)).toEqual({ key: 'min', n: 14 });
    expect(agoUnit(before(3 * 3_600_000), NOW)).toEqual({ key: 'hr', n: 3 });
    expect(agoUnit(before(26 * 3_600_000), NOW)).toEqual({ key: 'yesterday' });
    expect(agoUnit(before(5 * 86_400_000), NOW)).toEqual({ key: 'day', n: 5 });
    expect(shortAgo(before(10_000), NOW)).toBe('<1m');
    expect(shortAgo(before(2 * 86_400_000), NOW)).toBe('2d');
  });

  it('shortens token counts and strips markup', () => {
    expect(fmtTokens(950)).toBe('950');
    expect(fmtTokens(1234)).toBe('1.2k');
    expect(stripTags('<b>Hook</b> health: ok')).toBe('Hook health: ok');
  });
});

describe('agents', () => {
  it('lists enabled tools in the apps/web order without agents-md', () => {
    expect(enabledAgentIds(['codex', 'agents-md', 'zeta', 'cursor'])).toEqual(['cursor', 'codex', 'zeta']);
    expect(pickerAgents(['kiro'], 'codex')).toEqual(['kiro', 'codex']);
    expect(pickerAgents(['kiro'], 'kiro')).toEqual(['kiro']);
  });
});
