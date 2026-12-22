import { describe, expect, it } from 'vitest';
import { createInstallStaging } from './install-staging.js';
import type { Prepared } from '../install/service.js';

const prepared = (token: string): Prepared =>
  ({
    token,
    detected: { type: 'upload' },
    source: { type: 'upload', label: 'upload' },
    candidates: [],
    servers: [],
    notes: [],
  }) as Prepared;

describe('install staging', () => {
  it('hands back a prepared preview until it is dropped or expires', () => {
    let now = 0;
    const staging = createInstallStaging(() => now);
    staging.put('t1', prepared('t1'));
    expect(staging.take('t1')?.token).toBe('t1');
    staging.drop('t1');
    expect(staging.take('t1')).toBeNull();
    staging.put('t2', prepared('t2'));
    now += 16 * 60_000;
    expect(staging.take('t2')).toBeNull();
  });

  it('keeps at most 20 previews', () => {
    const staging = createInstallStaging(() => 0);
    for (let i = 0; i < 25; i++) staging.put(`t${i}`, prepared(`t${i}`));
    expect(staging.take('t0')).toBeNull();
    expect(staging.take('t24')).not.toBeNull();
  });
});
