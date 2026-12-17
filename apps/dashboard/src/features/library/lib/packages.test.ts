import { describe, expect, it } from 'vitest';
import type { VersionsData } from '@acc/server-client/browser';
import { barPercent, cellBadge, dayText, diffLineKind, nextMinor, scopeIds, versionsSummary, whenText } from './packages';

describe('package list helpers', () => {
  it('cut ISO times', () => {
    expect(whenText('2026-01-02T03:04:05.000Z')).toBe('2026-01-02 03:04');
    expect(dayText('2026-01-02T03:04:05.000Z')).toBe('2026-01-02');
  });

  it('read the scope of a row', () => {
    expect(scopeIds({ scope: { type: 'global' } })).toBeNull();
    expect(scopeIds({ scope: { type: 'workspaces', ids: ['a', 'b'] } })).toEqual(['a', 'b']);
  });

  it('classify diff lines', () => {
    expect(['+a', '-b', '@@ -1 +1 @@', ' c', ''].map(diffLineKind)).toEqual(['add', 'del', 'hunk', 'ctx', 'ctx']);
  });
});

describe('versions helpers', () => {
  it('suggest the next minor release', () => {
    expect(nextMinor('1.3.0')).toBe('1.4.0');
    expect(nextMinor('x')).toBe('x.y.z');
  });

  it('choose the badge of a matrix cell', () => {
    const cell = (version: string | null, state: 'none' | 'error' | 'drift' | 'synced') => ({ version, state, drift: 0 });
    expect(cellBadge(cell(null, 'none'), '1.0.0')).toBe('none');
    expect(cellBadge(cell('1.0.0', 'error'), '1.0.0')).toBe('error');
    expect(cellBadge(cell('0.9.0', 'drift'), '1.0.0')).toBe('drift');
    expect(cellBadge(cell('0.9.0', 'synced'), '1.0.0')).toBe('behind');
    expect(cellBadge(cell('1.0.0', 'synced'), '1.0.0')).toBe('synced');
  });

  it('count workspaces and machines on the latest version', () => {
    const data = {
      latest: '1.1.0',
      workspaces: [
        { id: 'a', version: '1.1.0' },
        { id: 'b', version: '1.0.0' },
        { id: 'c', version: null },
      ],
      machines: ['m1', 'm2'],
      distribution: [{ version: '1.1.0', workspaces: 1, machines: 1 }],
    } as unknown as VersionsData;
    expect(versionsSummary(data)).toEqual({ total: 3, onLatest: 1, behindWs: 2, machinesOn: 1, behindMachines: 1, maxWs: 3 });
    expect(versionsSummary({ ...data, workspaces: [], distribution: [] }).maxWs).toBe(1);
  });

  it('size a bar', () => {
    expect(barPercent(1, 3)).toBe(33);
    expect(barPercent(0, 1)).toBe(0);
  });
});
