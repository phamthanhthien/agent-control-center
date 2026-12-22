import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPool, serverConfigHash } from './pool.js';
import type { ConnectHooks, Connector, Downstream, GatewayServerDef } from './types.js';

const def = (id: string, extra: Partial<GatewayServerDef> = {}): GatewayServerDef => ({ id, source: 'tool', command: 'node', args: [], env: {}, ...extra });

/** A connector that counts starts and lets a test crash or delay a server. */
function fake() {
  const starts: string[] = [];
  const hooks = new Map<string, ConnectHooks>();
  const closed: string[] = [];
  const behavior = { delayMs: 0, failStart: false, callError: null as Error | null };
  const connector: Connector = async (server, connectHooks) => {
    starts.push(server.id);
    hooks.set(server.id, connectHooks);
    if (behavior.delayMs) await new Promise((resolve) => setTimeout(resolve, behavior.delayMs));
    if (behavior.failStart) throw new Error('spawn failed');
    const downstream: Downstream = {
      listTools: async () => ({ tools: [{ name: 'a', inputSchema: {} }], version: '1' }),
      callTool: async (name) => {
        if (behavior.callError) throw behavior.callError;
        return { isError: false, content: [{ type: 'text', text: `${server.id}:${name}` }] };
      },
      close: async () => {
        closed.push(server.id);
      },
      pid: () => null,
    };
    return downstream;
  };
  return { connector, starts, hooks, closed, behavior };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('gateway pool', () => {
  it('starts a server once and reuses it for the next calls', async () => {
    const f = fake();
    const pool = createPool({ connector: f.connector });
    await pool.call(def('a'), 'x', {});
    await pool.call(def('a'), 'y', {});
    await pool.list(def('a'));
    expect(f.starts).toEqual(['a']);
    expect(pool.stats().live).toMatchObject([{ server: 'a', calls: 2 }]);
    await pool.close();
    expect(f.closed).toEqual(['a']);
    expect(pool.stats().live).toEqual([]);
  });

  it('lets concurrent callers share one start', async () => {
    const f = fake();
    f.behavior.delayMs = 20;
    const pool = createPool({ connector: f.connector });
    await Promise.all([pool.acquire(def('a')), pool.acquire(def('a')), pool.call(def('a'), 'x', {})]);
    expect(f.starts).toEqual(['a']);
    await pool.close();
  });

  it('closes a server after it has been idle for idleMs, and starts it again on the next call', async () => {
    vi.useFakeTimers();
    const f = fake();
    const pool = createPool({ connector: f.connector, idleMs: 1000 });
    await pool.call(def('a'), 'x', {});
    await vi.advanceTimersByTimeAsync(999);
    expect(f.closed).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(f.closed).toEqual(['a']);
    expect(pool.stats().live).toEqual([]);
    await pool.call(def('a'), 'x', {});
    expect(f.starts).toEqual(['a', 'a']);
    await pool.close();
  });

  it('restarts the idle timer on every use', async () => {
    vi.useFakeTimers();
    const f = fake();
    const pool = createPool({ connector: f.connector, idleMs: 1000 });
    await pool.call(def('a'), 'x', {});
    await vi.advanceTimersByTimeAsync(800);
    await pool.call(def('a'), 'x', {});
    await vi.advanceTimersByTimeAsync(800);
    expect(f.closed).toEqual([]);
    await pool.close();
  });

  it('closes the least recently used server when maxLive is reached', async () => {
    vi.useFakeTimers();
    const f = fake();
    const pool = createPool({ connector: f.connector, maxLive: 2 });
    await pool.call(def('a'), 'x', {});
    await vi.advanceTimersByTimeAsync(10);
    await pool.call(def('b'), 'x', {});
    await vi.advanceTimersByTimeAsync(10);
    await pool.call(def('a'), 'x', {});
    await vi.advanceTimersByTimeAsync(10);
    await pool.call(def('c'), 'x', {});
    expect(f.closed).toEqual(['b']);
    expect(
      pool
        .stats()
        .live.map((item) => item.server)
        .sort()
    ).toEqual(['a', 'c']);
    await pool.close();
  });

  it('restarts a server that crashed while idle, without an error for the caller', async () => {
    const f = fake();
    const pool = createPool({ connector: f.connector });
    await pool.call(def('a'), 'x', {});
    f.hooks.get('a')?.onClosed();
    expect(pool.stats().live).toEqual([]);
    await expect(pool.call(def('a'), 'x', {})).resolves.toMatchObject({ isError: false });
    expect(f.starts).toEqual(['a', 'a']);
    await pool.close();
  });

  it('reports a call that was running when the server died, and does not repeat it', async () => {
    const f = fake();
    const pool = createPool({ connector: f.connector });
    f.behavior.callError = new Error('Connection closed');
    await pool.call(def('a'), 'x', {}).catch(() => undefined);
    // The server is still marked live here, because only a crash notice removes it: simulate it.
    f.hooks.get('a')?.onClosed();
    await expect(pool.call(def('a'), 'x', {})).rejects.toThrow('Connection closed');
    expect(f.starts.length).toBe(2);
    await pool.close();
  });

  it('repeats a listing once when the server died while answering', async () => {
    const f = fake();
    let first = true;
    const pool = createPool({
      connector: async (server, hooks) => {
        const downstream = await f.connector(server, hooks);
        if (!first) return downstream;
        first = false;
        return {
          ...downstream,
          listTools: async () => {
            hooks.onClosed();
            throw new Error('Connection closed');
          },
        };
      },
    });
    await expect(pool.list(def('a'))).resolves.toMatchObject({ tools: [{ name: 'a' }] });
    expect(f.starts).toEqual(['a', 'a']);
    await pool.close();
  });

  it('reports a start that fails and leaves nothing in the pool', async () => {
    const f = fake();
    f.behavior.failStart = true;
    const pool = createPool({ connector: f.connector });
    await expect(pool.acquire(def('a'))).rejects.toThrow('spawn failed');
    expect(pool.stats().live).toEqual([]);
    f.behavior.failStart = false;
    await expect(pool.acquire(def('a'))).resolves.toBeDefined();
    await pool.close();
  });

  it('gives up on a start that takes longer than startTimeoutMs and closes it when it arrives late', async () => {
    const f = fake();
    f.behavior.delayMs = 80;
    const pool = createPool({ connector: f.connector, startTimeoutMs: 20 });
    await expect(pool.acquire(def('a'))).rejects.toThrow(/did not start within 20 ms/);
    await vi.waitFor(() => expect(f.closed).toEqual(['a']));
    expect(pool.stats().live).toEqual([]);
    await pool.close();
  });

  it('starts the server again when its config changed', async () => {
    const f = fake();
    const pool = createPool({ connector: f.connector });
    await pool.call(def('a', { args: ['one'] }), 'x', {});
    await pool.call(def('a', { args: ['two'] }), 'x', {});
    expect(f.starts).toEqual(['a', 'a']);
    expect(f.closed).toEqual(['a']);
    await pool.close();
  });

  it('prewarms only the servers it was told to', async () => {
    const f = fake();
    const pool = createPool({ connector: f.connector, prewarm: ['b'] });
    await pool.prewarm([def('a'), def('b')]);
    expect(f.starts).toEqual(['b']);
    await pool.close();
  });

  it('forwards tools/list_changed with the server id', async () => {
    const f = fake();
    const seen: string[] = [];
    const pool = createPool({ connector: f.connector, onToolsChanged: (id) => seen.push(id) });
    await pool.acquire(def('a'));
    f.hooks.get('a')?.onToolsChanged();
    expect(seen).toEqual(['a']);
    await pool.close();
  });

  it('adds no process listener until a server starts, and removes them when the pool is closed', async () => {
    const f = fake();
    const before = process.listenerCount('exit');
    const pool = createPool({ connector: f.connector });
    expect(process.listenerCount('exit')).toBe(before);
    await pool.call(def('a'), 'x', {});
    expect(process.listenerCount('exit')).toBe(before + 1);
    await pool.close();
    expect(process.listenerCount('exit')).toBe(before);
  });
});

describe('serverConfigHash', () => {
  it('changes with command, args and url and with variable names, never with their values', () => {
    const base = serverConfigHash(def('a', { env: { TOKEN: 'one' } }));
    expect(serverConfigHash(def('a', { env: { TOKEN: 'two' } }))).toBe(base);
    expect(serverConfigHash(def('a', { env: { OTHER: 'one' } }))).not.toBe(base);
    expect(serverConfigHash(def('a', { env: { TOKEN: 'one' }, args: ['x'] }))).not.toBe(base);
    expect(serverConfigHash(def('a', { env: { TOKEN: 'one' }, url: 'https://x' }))).not.toBe(base);
  });
});
