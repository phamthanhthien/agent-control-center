import { describe, expect, it } from 'vitest';
import { resolveUsageRange } from '../../../lib/usage-range';
import { insightsSearchSchema, searchOfPreset, toRangeParams } from './insights-search';

const NOW = new Date(2026, 4, 20, 12);

describe('insights search', () => {
  it('reads a numeric preset the router parsed, and "today"', () => {
    expect(insightsSearchSchema.parse({ range: 7 })).toEqual({ range: 7 });
    expect(insightsSearchSchema.parse({ range: 'today' })).toEqual({ range: 'today' });
  });

  it('drops a range that is not a preset', () => {
    expect(insightsSearchSchema.parse({ range: 14 })).toEqual({});
    expect(insightsSearchSchema.parse({ range: 'forever' })).toEqual({});
  });

  it('keeps a custom range as text for resolveUsageRange to validate', () => {
    const search = insightsSearchSchema.parse({ from: '2026-05-01', to: '2026-05-10' });
    expect(resolveUsageRange(toRangeParams(search), NOW)).toEqual({ preset: 'custom', from: '2026-05-01', to: '2026-05-10' });
  });

  it('resolves a preset from the URL', () => {
    expect(resolveUsageRange(toRangeParams(insightsSearchSchema.parse({ range: 90 })), NOW).preset).toBe('90');
    expect(resolveUsageRange(toRangeParams({}), NOW).preset).toBe('30');
  });

  it('leaves the default preset out of the URL and round-trips the others', () => {
    expect(searchOfPreset('30')).toEqual({});
    expect(searchOfPreset('today')).toEqual({ range: 'today' });
    expect(searchOfPreset('7')).toEqual({ range: 7 });
    expect(resolveUsageRange(toRangeParams(searchOfPreset('90')), NOW).preset).toBe('90');
  });
});
