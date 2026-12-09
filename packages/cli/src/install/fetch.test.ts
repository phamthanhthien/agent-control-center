import { describe, expect, it } from 'vitest';
import { fetchSource } from './fetch.js';

const input = { type: 'raw', url: 'http://127.0.0.1:1/x/SKILL.md', name: 'SKILL.md' } as const;

function failure(code: string, message: string): Error {
  return new TypeError('fetch failed', { cause: Object.assign(new Error(message), { code }) });
}

describe('download network errors', () => {
  it('puts the underlying cause code and message in the error', async () => {
    const fetcher = async (): Promise<Response> => {
      throw failure('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:1');
    };
    await expect(fetchSource(input, { fetcher })).rejects.toThrow(/fetch failed \(ECONNREFUSED connect ECONNREFUSED 127\.0\.0\.1:1\)/);
  });

  it('repeats once after a reset on a reused socket', async () => {
    let calls = 0;
    const fetcher = async (): Promise<Response> => {
      calls += 1;
      if (calls === 1) throw failure('ECONNRESET', 'read ECONNRESET');
      return new Response('---\nname: x\n---\n');
    };
    const fetched = await fetchSource(input, { fetcher });
    expect(calls).toBe(2);
    expect(fetched.files).toHaveLength(1);
  });

  it('gives up after a second reset', async () => {
    let calls = 0;
    const fetcher = async (): Promise<Response> => {
      calls += 1;
      throw failure('ECONNRESET', 'read ECONNRESET');
    };
    await expect(fetchSource(input, { fetcher })).rejects.toThrow(/ECONNRESET read ECONNRESET/);
    expect(calls).toBe(2);
  });
});
