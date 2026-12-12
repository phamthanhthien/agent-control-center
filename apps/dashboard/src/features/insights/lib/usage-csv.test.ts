import type { InsightsResponse } from '@acc/server-client/browser';
import { describe, expect, it } from 'vitest';
import { usageCsv, usageCsvName, USAGE_CSV_KINDS } from './usage-csv';

const group = (key: string, over: Partial<InsightsResponse['byDay'][number]> = {}): InsightsResponse['byDay'][number] => ({
  key,
  sessions: 2,
  turns: 5,
  toolCalls: 10,
  toolFailures: 1,
  failureRate: 0.1,
  edits: 3,
  tokens: null,
  inputTokens: null,
  outputTokens: null,
  cachedTokens: null,
  peakContextPct: 42,
  cost: null,
  ...over,
});

const insights: InsightsResponse = {
  range: { from: '2026-05-01', to: '2026-05-02' },
  totals: { ...group('total'), cost: null },
  byAgent: [group('kiro', { tokens: 1200, inputTokens: 1000, outputTokens: 150, cachedTokens: 50 })],
  byRepo: [group('=cmd|calc'), group('has,comma "quote"')],
  byDay: [group('2026-05-01')],
  topTools: [{ tool: 'Read', calls: 7, failures: 1 }],
  slowTools: [{ tool: 'Bash', avgMs: 1500, maxMs: 4000, timed: 3 }],
  topFiles: [{ repo: 'acc', path: 'src/a.ts', edits: 4 }],
  multiAgent: { attributed: false, sessions: 0, shares: [] },
};

describe('usageCsv', () => {
  it('writes a header and one line per group, with "not reported" tokens as an empty cell', () => {
    const lines = usageCsv(insights, 'day').trimEnd().split('\n');
    expect(lines[0]).toBe('day,sessions,turns,tool_calls,tool_failures,failure_rate,edits,tokens,input_tokens,output_tokens,cached_tokens,peak_context_pct');
    expect(lines[1]).toBe('2026-05-01,2,5,10,1,0.1,3,,,,,42');
  });

  it('keeps token numbers when an agent reported them', () => {
    expect(usageCsv(insights, 'agent').split('\n')[1]).toBe('kiro,2,5,10,1,0.1,3,1200,1000,150,50,42');
  });

  it('quotes separators and defuses spreadsheet formulas', () => {
    const lines = usageCsv(insights, 'repo').trimEnd().split('\n');
    expect(lines[1]?.startsWith(`"'=cmd|calc",`)).toBe(true);
    expect(lines[2]?.startsWith('"has,comma ""quote""",')).toBe(true);
  });

  it('writes the tool, slow tool and file tables', () => {
    expect(usageCsv(insights, 'tool')).toBe('tool,calls,failures\nRead,7,1\n');
    expect(usageCsv(insights, 'slow')).toBe('tool,avg_ms,max_ms,timed_calls\nBash,1500,4000,3\n');
    expect(usageCsv(insights, 'file')).toBe('repo,path,edits\nacc,src/a.ts,4\n');
  });

  it('has a table for every kind and names the file after the range', () => {
    for (const kind of USAGE_CSV_KINDS) expect(usageCsv(insights, kind).length).toBeGreaterThan(0);
    expect(usageCsvName('day', insights.range)).toBe('acc-insights-day-2026-05-01_2026-05-02.csv');
  });
});
