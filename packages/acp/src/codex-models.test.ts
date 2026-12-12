import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CODEX_FALLBACK_MODELS, codexModelsCacheFile, discoverAgentModels, parseCodexModelsCache, readCodexModelsCache } from './codex-models.js';

const cache = JSON.stringify({
  fetched_at: '2026-01-01T00:00:00Z',
  models: [
    { slug: 'gpt-b', visibility: 'list', priority: 2 },
    { slug: 'gpt-hidden', visibility: 'hide', priority: 0 },
    { slug: 'gpt-a', visibility: 'list', priority: 1 },
    { slug: 'gpt-c' },
    { slug: 'gpt-a', visibility: 'list', priority: 5 },
    { display_name: 'no slug' },
  ],
});

describe('parseCodexModelsCache', () => {
  it('lists the visible slugs by priority, once each', () => {
    expect(parseCodexModelsCache(cache)).toEqual(['gpt-a', 'gpt-b', 'gpt-c']);
  });

  it('reads nothing from a broken or unexpected file', () => {
    expect(parseCodexModelsCache('{not json')).toEqual([]);
    expect(parseCodexModelsCache('null')).toEqual([]);
    expect(parseCodexModelsCache('{"models": 3}')).toEqual([]);
  });
});

describe('readCodexModelsCache', () => {
  it('reads the file, and nothing when it is missing', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-codex-'));
    const file = path.join(dir, 'models_cache.json');
    expect(readCodexModelsCache(file)).toEqual([]);
    writeFileSync(file, cache);
    expect(readCodexModelsCache(file)).toEqual(['gpt-a', 'gpt-b', 'gpt-c']);
  });

  it('follows CODEX_HOME', () => {
    const home = path.join(tmpdir(), 'home');
    expect(codexModelsCacheFile({}, home)).toBe(path.join(home, '.codex', 'models_cache.json'));
    expect(codexModelsCacheFile({ CODEX_HOME: path.join(tmpdir(), 'cx') }, home)).toBe(path.join(tmpdir(), 'cx', 'models_cache.json'));
  });
});

describe('discoverAgentModels', () => {
  it('answers Codex from its cache without starting the agent', async () => {
    let probed = 0;
    const models = await discoverAgentModels('codex', { codexCache: () => ['gpt-a'], probe: async () => (probed++, ['x']) });
    expect(models).toEqual(['gpt-a']);
    expect(probed).toBe(0);
  });

  it('probes Codex without a cache, then falls back to the curated list', async () => {
    expect(await discoverAgentModels('codex', { codexCache: () => [], probe: async () => ['p1'] })).toEqual(['p1']);
    expect(await discoverAgentModels('codex', { codexCache: () => [], probe: async () => [] })).toEqual([...CODEX_FALLBACK_MODELS]);
    expect(
      await discoverAgentModels('codex', {
        codexCache: () => [],
        probe: async () => {
          throw new Error('timeout');
        },
      })
    ).toEqual([...CODEX_FALLBACK_MODELS]);
  });

  it('probes every other agent, and lets its failure through', async () => {
    let cacheRead = 0;
    expect(await discoverAgentModels('cursor', { codexCache: () => (cacheRead++, ['no']), probe: async () => ['c1'] })).toEqual(['c1']);
    expect(cacheRead).toBe(0);
    await expect(
      discoverAgentModels('kiro', {
        probe: async () => {
          throw new Error('down');
        },
      })
    ).rejects.toThrow('down');
  });
});
