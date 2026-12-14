import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import type { OnboardingReport, SetupServices } from './setup.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };
const post = { method: 'POST', headers: auth };

const onboarding: OnboardingReport = {
  machine: { hostname: 'box', os: 'Linux · linux · x64', machineId: 'box-1', node: '22.16.0', home: '/home/a' },
  tools: [{ key: 'kiro', name: 'Kiro', found: true, version: '1.2.3', location: '/usr/bin/kiro', note: 'adapter: kiro' }],
  registry: { path: '~/acc/registry', valid: true, counts: '3 rules · 1 skills · 2 prompts · 1 agents', version: '1.0.0' },
  workspace: { path: '~/work/app', stack: ['TypeScript'], summary: 'Branch main · git clean · 0 AI-config files already tracked', hasRepo: true },
  profiles: ['base'],
  defaults: { profile: 'base', delivery: 'local', content: 'hybrid' },
  targets: { kiro: true, cursor: false },
  dbExists: true,
};

describe('setup routes', () => {
  it('answer 503 until the services are injected, and need the token', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request('http://localhost/api/v1/machines', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/onboarding', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/onboarding/init', post)).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/machines', { headers: { host: 'localhost' } })).status).toBe(401);
  });

  it('serve the injected machine facts and onboarding report', async () => {
    const setup: SetupServices = {
      machines: async () => ({
        rulesVersion: '1.0.0',
        missingWorkspaces: [],
        local: { machineId: 'box-1', hostname: 'box', os: 'Linux · linux · x64', acc: '0.2.0', node: '22.16.0', detectedOn: '2026-01-02 03:04' },
      }),
      onboarding: async () => onboarding,
      init: async () => ({ ok: true, message: 'Initialized machine box-1 (linux).' }),
    };
    const app = createApp(container, 'secret', { setup });
    const machines = await app.request('http://localhost/api/v1/machines', { headers: auth });
    expect(machines.status).toBe(200);
    expect(((await machines.json()) as { local: { machineId: string } }).local.machineId).toBe('box-1');
    const report = await app.request('http://localhost/api/v1/onboarding', { headers: auth });
    expect(await report.json()).toEqual(onboarding);
  });

  it('runs init and maps a failure to 422', async () => {
    const calls: string[] = [];
    const ok = createApp(container, 'secret', {
      setup: {
        machines: async () => ({ rulesVersion: null, local: null, missingWorkspaces: [] }),
        onboarding: async () => onboarding,
        init: async () => (calls.push('init'), { ok: true, message: 'Initialized machine box-1 (linux).' }),
      },
    });
    const done = await ok.request('http://localhost/api/v1/onboarding/init', post);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, message: 'Initialized machine box-1 (linux).' });
    expect(calls).toEqual(['init']);

    const bad = createApp(container, 'secret', {
      setup: {
        machines: async () => ({ rulesVersion: null, local: null, missingWorkspaces: [] }),
        onboarding: async () => onboarding,
        init: async () => ({ ok: false, error: 'no registry' }),
      },
    });
    const failed = await bad.request('http://localhost/api/v1/onboarding/init', post);
    expect(failed.status).toBe(422);
    expect(await failed.json()).toEqual({ status: 'rejected', error: 'no registry' });
  });
});
