import { describe, expect, it } from 'vitest';
import { runDuration, runKind } from './runs';

describe('runDuration', () => {
  it('formats short, second and minute durations', () => {
    expect(runDuration({ startedAt: '2026-05-20T10:00:00Z', finishedAt: '2026-05-20T10:00:01.234Z' })).toBe('1.2s');
    expect(runDuration({ startedAt: '2026-05-20T10:00:00Z', finishedAt: '2026-05-20T10:00:45Z' })).toBe('45s');
    expect(runDuration({ startedAt: '2026-05-20T10:00:00Z', finishedAt: '2026-05-20T10:03:05Z' })).toBe('3m 05s');
  });

  it('is null while a run is open or its times are wrong', () => {
    expect(runDuration({ startedAt: '2026-05-20T10:00:00Z', finishedAt: null })).toBeNull();
    expect(runDuration({ startedAt: '2026-05-20T10:00:10Z', finishedAt: '2026-05-20T10:00:00Z' })).toBeNull();
    expect(runDuration({ startedAt: 'x', finishedAt: 'y' })).toBeNull();
  });
});

describe('runKind', () => {
  it('maps a result to a status kind', () => {
    expect(runKind('ok')).toBe('synced');
    expect(runKind('running')).toBe('running');
    expect(runKind('failed')).toBe('error');
  });
});
