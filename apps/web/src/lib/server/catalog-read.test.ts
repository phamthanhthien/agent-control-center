import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acpEnabled, doctorReport } from '@acc/cli';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { createReadServices } from '@acc/server/reads';
import { readCatalogView } from './catalog';
import { readConsoleData } from './integrations';
import { readMonitor } from './monitor';

const saved = { home: process.env.ACC_HOME, root: process.env.ACC_ROOT, mode: process.env.ACC_READ_MODE };
let home: string;
let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-cat-read-root-')));
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-cat-read-home-')));
  mkdirSync(path.join(root, 'registry', 'prompts'), { recursive: true });
  mkdirSync(path.join(root, 'registry', 'rules'), { recursive: true });
  writeFileSync(
    path.join(root, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local }\ntargets:\n  - { id: kiro, use: builtin:kiro, enabled: true }\n'
  );
  writeFileSync(path.join(root, 'registry', 'prompts', 'plan.md'), '---\nid: plan\ntitle: Plan\ndescription: Plan it\n---\nPlan {{topic}}\n');
  writeFileSync(path.join(root, 'registry', 'rules', 'style.md'), '---\nid: style\ntitle: Style\nactivation: always\ncritical: true\n---\nBe tidy.\n');
  symlinkSync(path.join(process.cwd(), 'packages'), path.join(root, 'packages'), 'junction');
  process.env.ACC_HOME = home;
  process.env.ACC_ROOT = root;
  delete process.env.ACC_READ_MODE;
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.home],
    ['ACC_ROOT', saved.root],
    ['ACC_READ_MODE', saved.mode],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('catalog reads', () => {
  it('give the same catalog, monitor rules and console prompts from a running server as from this process', async () => {
    const direct = await readCatalogView();
    expect(direct.rules.map((rule) => rule.id)).toEqual(['style']);
    expect(direct.prompts.map((prompt) => prompt.id)).toEqual(['plan']);
    expect(direct.rulesVersion).toBe('1.0.0');
    const directMonitor = await readMonitor();
    const directConsole = await readConsoleData();
    expect(directMonitor.criticalRules).toBe(1);
    expect(directConsole.prompts.map((prompt) => prompt.id)).toEqual(['plan']);

    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const reads = createReadServices({ home, root, doctor: () => doctorReport(root), acp: acpEnabled });
    const stopped = runServer(container, { home, appVersion: 'test', reads });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(await readCatalogView()).toEqual(direct);
      const servedMonitor = await readMonitor();
      expect(servedMonitor.rules).toEqual(directMonitor.rules);
      expect(servedMonitor.rulesVersion).toBe(directMonitor.rulesVersion);
      expect(await readConsoleData()).toEqual(directConsole);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('falls back to this process when the server does not answer', async () => {
    const direct = await readCatalogView();
    process.env.ACC_READ_MODE = 'server';
    expect(await readCatalogView()).toEqual(direct);
  });
});
