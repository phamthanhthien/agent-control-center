import { describe, expect, it, vi } from 'vitest';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));

import { assertLocalRequest, rejectNonLocal } from './local';

const request = (host: string) => new Request('http://example.test/x', { headers: { host } });

describe('assertLocalRequest', () => {
  it.each(['127.0.0.1:3456', 'localhost:3456', '[::1]:3456', 'LOCALHOST'])('accepts the Host header %s', async (host) => {
    hostHeader.value = host;
    await expect(assertLocalRequest()).resolves.toBeUndefined();
  });

  it.each(['evil.example.com', '127.0.0.1.evil.com:3456', '192.168.1.5:3456', ''])('rejects the Host header "%s"', async (host) => {
    hostHeader.value = host;
    await expect(assertLocalRequest()).rejects.toThrow('127.0.0.1');
  });

  it('rejects a missing Host header', async () => {
    hostHeader.value = null;
    await expect(assertLocalRequest()).rejects.toThrow('127.0.0.1');
  });

  it('reads the Host of the request it is given instead of the ambient one', async () => {
    hostHeader.value = 'evil.example.com';
    await expect(assertLocalRequest(request('127.0.0.1:3456'))).resolves.toBeUndefined();
    hostHeader.value = '127.0.0.1:3456';
    await expect(assertLocalRequest(request('evil.example.com'))).rejects.toThrow('127.0.0.1');
  });
});

describe('rejectNonLocal', () => {
  it('returns null for a local request and a 403 for any other', async () => {
    expect(await rejectNonLocal(request('localhost:3456'))).toBeNull();
    const rejected = await rejectNonLocal(request('evil.example.com'));
    expect(rejected?.status).toBe(403);
    expect(await rejected?.text()).toContain('127.0.0.1');
  });
});
