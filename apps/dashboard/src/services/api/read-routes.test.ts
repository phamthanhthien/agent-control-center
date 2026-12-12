import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBudgetThresholds, getBudgetTrend } from './budget';
import { ApiError } from './client';
import { getHandoffSwitches, getRepoHandoff, getSessionHandoff, getThreads } from './handoffs';
import { getHealthReport } from './health';
import { getInsights } from './insights';
import { getMcp, getSpeckit, getSpeckitExtensions, getTargets } from './integrations';
import { getWorkspace, getWorkspaces } from './workspaces';

/** The pages of PR 4 read these routes. The tests pin the URL each call builds and how an error answer becomes an ApiError. */

const calls: { url: string; method: string }[] = [];
let answer: { status: number; body: unknown } = { status: 200, body: {} };

beforeEach(() => {
  calls.length = 0;
  answer = { status: 200, body: {} };
  vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:4999' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      calls.push({ url: new URL(request.url).pathname + new URL(request.url).search, method: request.method });
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('read routes', () => {
  it('asks each list route with GET and no body', async () => {
    await getWorkspaces();
    await getThreads();
    await getHandoffSwitches();
    await getBudgetThresholds();
    await getHealthReport();
    await getTargets();
    await getMcp();
    await getSpeckit();
    await getSpeckitExtensions();
    expect(calls.map((c) => c.url)).toEqual([
      '/api/v1/workspaces',
      '/api/v1/threads',
      '/api/v1/handoffs/switches',
      '/api/v1/budget/thresholds',
      '/api/v1/health/report',
      '/api/v1/integrations/targets',
      '/api/v1/integrations/mcp',
      '/api/v1/speckit',
      '/api/v1/speckit/extensions',
    ]);
    expect(new Set(calls.map((c) => c.method))).toEqual(new Set(['GET']));
  });

  it('puts the id in the path, encoded', async () => {
    await getWorkspace('my repo');
    await getBudgetTrend('a.b-c');
    await getRepoHandoff('x y');
    await getSessionHandoff('acc', 'sess 1');
    expect(calls.map((c) => c.url)).toEqual([
      '/api/v1/workspaces/my%20repo',
      '/api/v1/budget/trend/a.b-c',
      '/api/v1/handoffs/repos/x%20y',
      '/api/v1/handoffs/repos/acc/sessions/sess%201',
    ]);
  });

  it('sends the insights range as from and to', async () => {
    await getInsights({ from: '2026-05-01', to: '2026-05-20' });
    expect(calls[0]?.url).toBe('/api/v1/insights?from=2026-05-01&to=2026-05-20');
  });

  it('returns the JSON body of a 200', async () => {
    answer = { status: 200, body: { ids: ['a'], workspaces: [], runs: [], drift: [], driftFiles: [], targets: [] } };
    await expect(getWorkspaces()).resolves.toMatchObject({ ids: ['a'] });
  });

  it('turns a 503 and a 404 into an ApiError with the server status text', async () => {
    answer = { status: 503, body: { status: 'unavailable' } };
    await expect(getThreads()).rejects.toMatchObject({ name: 'ApiError', status: 503, code: 'unavailable' });
    answer = { status: 404, body: { status: 'not-found' } };
    const error = await getWorkspace('nope').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, code: 'not-found' });
  });
});
