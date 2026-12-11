import { describe, expect, it } from 'vitest';
import type { SpeckitSpecRow } from '@/services/api/integrations-types';
import { constitutionCounts, currentStage, specifyNumber, specsOf, taskPercent } from './speckit';

describe('currentStage', () => {
  it('is the running stage', () => {
    expect(currentStage(['d', 'd', 'r', '', '', '', ''])).toBe('plan');
  });

  it('is the stage after the last one done when none is running', () => {
    expect(currentStage(['d', 'd', 'd', '', '', '', ''])).toBe('tasks');
  });

  it('starts at specify and ends at done', () => {
    expect(currentStage(['', '', '', '', '', '', ''])).toBe('specify');
    expect(currentStage(['d', 'd', 'd', 'd', 'd', 'd', 'd'])).toBe('done');
  });
});

describe('taskPercent', () => {
  it('rounds the share and is 0 without tasks', () => {
    expect(taskPercent(1, 3)).toBe(33);
    expect(taskPercent(3, 3)).toBe(100);
    expect(taskPercent(5, 3)).toBe(100);
    expect(taskPercent(0, 0)).toBe(0);
  });
});

describe('helpers', () => {
  const spec = (workspace: string, name: string) => ({ workspace, name }) as SpeckitSpecRow;
  it('filters the specs of one workspace', () => {
    const data = { specs: [spec('a', '001'), spec('b', '002'), spec('a', '003')] };
    expect(specsOf(data, 'a').map((s) => s.name)).toEqual(['001', '003']);
    expect(specsOf(data)).toHaveLength(3);
  });

  it('counts constitutions', () => {
    expect(
      constitutionCounts([
        { id: 'a', version: '1.0', amended: 'now', status: 'present', latest: '1.0' },
        { id: 'b', version: '0.9', amended: 'now', status: 'behind', latest: '1.0' },
        { id: 'c', version: null, amended: null, status: 'none', latest: '1.0' },
      ])
    ).toEqual({ present: 1, none: 1 });
  });

  it('strips the CLI name from the version', () => {
    expect(specifyNumber('specify 0.4.1')).toBe('0.4.1');
    expect(specifyNumber(null)).toBeNull();
  });
});
