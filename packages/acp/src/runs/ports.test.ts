import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { EXCLUDED_PORTS, FIRST_PORT, pickPort } from './ports.js';

const listen = (port: number): Promise<net.Server> =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

describe('pickPort', () => {
  it('starts at 3460 and never returns 3456-3459', async () => {
    expect(FIRST_PORT).toBe(3460);
    expect([...EXCLUDED_PORTS].sort()).toEqual([3456, 3457, 3458, 3459]);
    // A probe that says every port is free still gets nothing below 3460.
    const asked: number[] = [];
    const port = await pickPort({ from: 3440, isFree: async (p) => (asked.push(p), true) });
    expect(port).toBe(3460);
    expect(asked.some((p) => p >= 3456 && p <= 3459)).toBe(false);
  });

  it('skips the excluded ports even when the search starts inside them', async () => {
    expect(await pickPort({ from: 3457, isFree: async () => true })).toBe(3460);
  });

  it('skips ports that are taken, using a real bind', async () => {
    const taken = await pickPort({});
    const server = await listen(taken);
    try {
      const next = await pickPort({ from: taken });
      expect(next).toBeGreaterThan(taken);
      expect(next).toBeGreaterThanOrEqual(3460);
    } finally {
      server.close();
    }
  });

  it('skips ports another run of this process already holds', async () => {
    const port = await pickPort({ isFree: async () => true, reserved: new Set([3460, 3461]) });
    expect(port).toBe(3462);
  });

  it('gives up with a clear error when nothing is free', async () => {
    await expect(pickPort({ isFree: async () => false, attempts: 5 })).rejects.toThrow(/No free port/);
  });
});
