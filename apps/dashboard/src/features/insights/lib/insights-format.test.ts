import { describe, expect, it } from 'vitest';
import { barPercent, fmtMs, percent } from './insights-format';

describe('percent', () => {
  it('prints a rate with one decimal, two for a tiny one, and a dash for none', () => {
    expect(percent(0.1)).toBe('10.0%');
    expect(percent(0)).toBe('0.0%');
    expect(percent(0.0004)).toBe('0.04%');
    expect(percent(null)).toBe('\u2014');
  });
});

describe('fmtMs', () => {
  it('uses ms, seconds and minutes', () => {
    expect(fmtMs(640)).toBe('640 ms');
    expect(fmtMs(1500)).toBe('1.5s');
    expect(fmtMs(12_400)).toBe('12s');
    expect(fmtMs(125_000)).toBe('2m 05s');
  });
});

describe('barPercent', () => {
  it('scales to the maximum and keeps a small value visible', () => {
    expect(barPercent(50, 100)).toBe(50);
    expect(barPercent(100, 100)).toBe(100);
    expect(barPercent(1, 1000)).toBe(2);
    expect(barPercent(0, 100)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
  });
});
