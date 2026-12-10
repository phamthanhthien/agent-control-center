import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));

import { MODELS_TTL_MS, createModelCache } from './model-probe';

function setup(answers: (string[] | Error)[]) {
  let clock = 1_000;
  const probe = vi.fn(async () => {
    const next = answers.shift() ?? [];
    if (next instanceof Error) throw next;
    return next;
  });
  const cache = createModelCache({ probe, now: () => clock });
  return { cache, probe, tick: (ms: number) => (clock += ms) };
}

describe('createModelCache', () => {
  it('probes once and answers from the cache for 24 hours', async () => {
    const { cache, probe, tick } = setup([['a', 'b'], ['c']]);
    expect(await cache.get('kiro')).toEqual({ models: ['a', 'b'], at: 1_000, failed: false });
    tick(MODELS_TTL_MS - 1);
    expect((await cache.get('kiro')).models).toEqual(['a', 'b']);
    expect(probe).toHaveBeenCalledTimes(1);
    tick(1);
    expect((await cache.get('kiro')).models).toEqual(['c']);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('keeps one cache entry per agent', async () => {
    const { cache, probe } = setup([['a'], ['b']]);
    await cache.get('kiro');
    expect((await cache.get('cursor')).models).toEqual(['b']);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('asks again on refresh', async () => {
    const { cache, probe } = setup([['a'], ['b']]);
    await cache.get('kiro');
    expect((await cache.get('kiro', { refresh: true })).models).toEqual(['b']);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('shares one probe between overlapping calls', async () => {
    const { cache, probe } = setup([['a']]);
    const [x, y] = await Promise.all([cache.get('kiro'), cache.get('kiro')]);
    expect(x).toBe(y);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('answers a failure as empty and tries again next time', async () => {
    const { cache, probe } = setup([new Error('boom'), ['a']]);
    expect(await cache.get('kiro')).toEqual({ models: [], at: 0, failed: true });
    expect((await cache.get('kiro')).models).toEqual(['a']);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('keeps the older list when a refresh fails', async () => {
    const { cache } = setup([['a'], new Error('boom')]);
    await cache.get('kiro');
    expect((await cache.get('kiro', { refresh: true })).models).toEqual(['a']);
  });
});
