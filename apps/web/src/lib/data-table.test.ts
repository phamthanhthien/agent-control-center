import { describe, expect, it } from 'vitest';
import { readColumnVisibility, writeColumnVisibility } from './data-table';

const IDS = ['repo', 'mode', 'tokens'] as const;

describe('readColumnVisibility', () => {
  it('gives the defaults when nothing is saved or the text is bad', () => {
    expect(readColumnVisibility(null, IDS, { tokens: false })).toEqual({ tokens: false });
    expect(readColumnVisibility('', IDS, { tokens: false })).toEqual({ tokens: false });
    expect(readColumnVisibility('{not json', IDS, { tokens: false })).toEqual({ tokens: false });
    expect(readColumnVisibility('[false]', IDS, { tokens: false })).toEqual({ tokens: false });
    expect(readColumnVisibility('null', IDS)).toEqual({});
  });

  it('lays the saved choice over the defaults', () => {
    expect(readColumnVisibility('{"tokens":true,"mode":false}', IDS, { tokens: false })).toEqual({ tokens: true, mode: false });
  });

  it('drops unknown columns and values that are not booleans', () => {
    expect(readColumnVisibility('{"gone":false,"repo":"no","mode":0,"tokens":true}', IDS, {})).toEqual({ tokens: true });
  });
});

describe('writeColumnVisibility', () => {
  it('keeps only what differs from the defaults', () => {
    expect(writeColumnVisibility({ repo: true, mode: false, tokens: false }, { tokens: false })).toBe('{"mode":false}');
    expect(writeColumnVisibility({ tokens: true }, { tokens: false })).toBe('{"tokens":true}');
    expect(writeColumnVisibility({}, {})).toBe('{}');
  });

  it('round-trips with readColumnVisibility', () => {
    const defaults = { tokens: false };
    const choice = { repo: true, mode: false, tokens: true };
    expect(readColumnVisibility(writeColumnVisibility(choice, defaults), IDS, defaults)).toEqual({ mode: false, tokens: true });
  });
});
