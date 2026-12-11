import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import { createReadServices, parseDoctorLines } from './reads.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-reads-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const container = () => createContainer({ home: dir, schemaVersion: 's', appVersion: 'a' });
const auth = { authorization: 'Bearer t', host: 'localhost' };
const get = (app: ReturnType<typeof createApp>, route: string, headers: Record<string, string> = { host: 'localhost' }) =>
  app.request(`http://localhost/api/v1/${route}`, { headers });

describe('read routes', () => {
  it('answer 503 without read services and 401 without the token', async () => {
    const app = createApp(container(), 't');
    for (const route of ['summary', 'shell', 'health/report', 'search']) {
      expect((await get(app, route)).status).toBe(401);
      expect((await get(app, route, auth)).status).toBe(503);
    }
  });

  it('serve empty answers for an empty home', async () => {
    const reads = createReadServices({ home: dir, root: dir, doctor: () => ['ok fine', 'warn careful', 'plain'], acp: () => false });
    const app = createApp(container(), 't', { reads });
    expect(await (await get(app, 'summary', auth)).json()).toEqual({ repos: [], runs: [], events: [] });
    const shell = (await (await get(app, 'shell', auth)).json()) as { driftCount: number; acp: boolean; usage: unknown };
    expect(shell).toMatchObject({ driftCount: 0, acp: false, usage: { agents: [], turns: 0, tokens: null } });
    const health = (await (await get(app, 'health/report', auth)).json()) as { counts: unknown };
    expect(health.counts).toEqual({ ok: 1, warn: 2, fail: 0 });
    const search = (await (await get(app, 'search', auth)).json()) as { group: string }[];
    expect(search.filter((entry) => entry.group === 'k_page')).toHaveLength(10);
  });

  it('turns a failing doctor into one failed check', async () => {
    const reads = createReadServices({
      home: dir,
      root: dir,
      doctor: () => {
        throw new Error('boom');
      },
      acp: () => true,
    });
    expect((await reads.health()).checks).toEqual([{ level: 'fail', text: 'boom' }]);
  });

  it('keeps unknown doctor lines as warnings', () => {
    expect(parseDoctorLines(['ok a', '', 'odd'])).toEqual([
      { level: 'ok', text: 'a' },
      { level: 'warn', text: 'odd' },
    ]);
  });
});
