import { describe, expect, it, vi } from 'vitest';

vi.mock('@acc/core', () => ({ loadRegistry: vi.fn(() => 'private registry'), loadConfig: vi.fn(() => 'private config') }));
vi.mock('@acc/cli', () => ({ resolveAccRoot: vi.fn(() => 'private root'), listTargets: vi.fn(() => 'private targets') }));

import { loadConfig } from '@acc/core';
import { readCatalog } from './catalog';
import { catalogReadChannel, type CatalogReadMeasurement } from './catalog-measurement';

describe('catalog read measurements', () => {
  it('records stages and errors without exposing catalog data', () => {
    const events: CatalogReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as CatalogReadMeasurement);
    catalogReadChannel.subscribe(listener);
    try {
      expect(readCatalog().registry).toBe('private registry');
      vi.mocked(loadConfig).mockImplementationOnce(() => {
        throw new Error('private error');
      });
      expect(() => readCatalog()).toThrow('private error');
      expect(events[0]).toMatchObject({
        operation: 'catalog.read',
        outcome: 'ok',
        registryMs: expect.any(Number),
        configMs: expect.any(Number),
        targetsMs: expect.any(Number),
      });
      expect(events[1]).toMatchObject({
        operation: 'catalog.read',
        outcome: 'error',
        registryMs: expect.any(Number),
        configMs: expect.any(Number),
        targetsMs: null,
      });
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      catalogReadChannel.unsubscribe(listener);
    }
  });
});
