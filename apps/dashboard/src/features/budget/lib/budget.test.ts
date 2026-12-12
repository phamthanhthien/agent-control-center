import { describe, expect, it } from 'vitest';
import { DEFAULT_THRESHOLDS, levelOf, nf, sparkPath, trendChange } from './budget';

describe('levelOf', () => {
  it('is ok below 80 percent of the limit, warn from there, over above the limit', () => {
    expect(levelOf(3999, 5000)).toBe('ok');
    expect(levelOf(4000, 5000)).toBe('warn');
    expect(levelOf(5000, 5000)).toBe('warn');
    expect(levelOf(5001, 5000)).toBe('over');
  });

  it('switches off for a limit of 0', () => {
    expect(levelOf(999_999, 0)).toBe('ok');
    expect(levelOf(1, -5)).toBe('ok');
  });

  it('has the defaults of the CLI', () => {
    expect(DEFAULT_THRESHOLDS).toEqual({ rules: 5000, skills: 3000, total: 15000, bundleSkills: 10 });
  });
});

describe('trend', () => {
  const points = [
    { day: '2026-05-01', total: 1000 },
    { day: '2026-05-02', total: 1500 },
    { day: '2026-05-03', total: 500 },
  ];

  it('reports the change between the first and the last day', () => {
    expect(trendChange(points)).toEqual({ first: points[0], last: points[2], delta: -500 });
    expect(trendChange(points.slice(0, 1))).toBeNull();
    expect(trendChange([])).toBeNull();
  });

  it('draws a polyline from the oldest to the newest point, high values at the top', () => {
    expect(sparkPath(points, 100, 20)).toBe('0.0,10.0 50.0,0.0 100.0,20.0');
    expect(
      sparkPath(
        [
          { day: 'a', total: 5 },
          { day: 'b', total: 5 },
        ],
        10,
        10
      )
    ).toBe('0.0,5.0 10.0,5.0');
    expect(sparkPath([], 10, 10)).toBe('');
  });

  it('groups thousands', () => {
    expect(nf(15000)).toBe('15,000');
  });
});
