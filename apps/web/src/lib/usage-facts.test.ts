import { describe, expect, it } from 'vitest';
import { V } from '@/lib/i18n/v4';
import { usageFacts, type FactKey } from './usage-facts';

const say =
  (lang: 'en' | 'vi') =>
  (key: FactKey, vars: Record<string, string | number>): string =>
    V[key][lang].replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name]));

const row = { id: 'kiro', sessions: 1, turns: 3, tokens: null, toolCalls: 0, failureRate: null, peakContextPct: null };

describe('usageFacts', () => {
  it('shows only turns for a tool with no tool calls, no context report and no tokens', () => {
    expect(usageFacts(row, say('en'))).toEqual(['3 turns']);
  });

  it('adds the failure rate and peak context, and never says "not reported"', () => {
    const facts = usageFacts({ ...row, toolCalls: 8, failureRate: 0.125, peakContextPct: 64 }, say('en'));
    expect(facts).toEqual(['3 turns', '12.5% tool failures', 'context peak 64%']);
    expect(facts.join(' ')).not.toMatch(/not reported/i);
  });

  it('keeps a 0% failure rate when there were tool calls, and hides it with none', () => {
    expect(usageFacts({ ...row, toolCalls: 4, failureRate: 0 }, say('en'))).toContain('0.0% tool failures');
    expect(usageFacts({ ...row, toolCalls: 0, failureRate: 0 }, say('en'))).toEqual(['3 turns']);
  });

  it('shows tokens only when the tool reported them', () => {
    expect(usageFacts({ ...row, tokens: 2500 }, say('en'))).toEqual(['3 turns', '2.5K tokens']);
  });

  it('has Vietnamese copy', () => {
    expect(usageFacts({ ...row, toolCalls: 2, failureRate: 0.5, peakContextPct: 10 }, say('vi'))).toEqual(['3 lượt', '50.0% lệnh lỗi', 'ngữ cảnh tối đa 10%']);
  });
});
