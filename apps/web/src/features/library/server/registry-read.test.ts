import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acpEnabled, doctorReport } from '@acc/cli';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { createReadServices } from '@acc/server/reads';
import { readAgents, readPrompts } from './registry';
import { readToolsData } from './tools';

const saved = { home: process.env.ACC_HOME, root: process.env.ACC_ROOT, mode: process.env.ACC_READ_MODE };
let home: string;
let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-lib-read-root-')));
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-lib-read-home-')));
  mkdirSync(path.join(root, 'registry', 'prompts'), { recursive: true });
  mkdirSync(path.join(root, 'registry', 'agents'), { recursive: true });
  writeFileSync(
    path.join(root, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local }\ntargets:\n  - { id: kiro, use: builtin:kiro, enabled: true }\n  - { id: cursor, use: builtin:cursor, enabled: true }\n'
  );
  writeFileSync(path.join(root, 'registry', 'prompts', 'plan.md'), '---\nid: plan\ntitle: Plan\ndescription: Plan it\n---\nPlan {{topic}}\n');
  mkdirSync(path.join(root, 'registry', 'tools'), { recursive: true });
  writeFileSync(
    path.join(root, 'registry', 'tools', 'demo.yaml'),
    'id: demo\nname: Demo\ndescription: A demo.\nversion: 1.2.3\ndefault: true\nkinds: [cli]\ninstall: { method: npm, package: demo-pkg, bin: demo }\n'
  );
  writeFileSync(path.join(root, 'registry', 'agents', 'scout.md'), '---\nname: scout\ndescription: Looks\ntools: [read]\n---\nLook.\n');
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

describe('library prompts and agents reads', () => {
  it('come from a running server the same as from the registry in this process (parity)', async () => {
    const directPrompts = await readPrompts();
    const directAgents = await readAgents();
    const directTools = await readToolsData();
    expect(directTools.tools.map((tool) => tool.id)).toEqual(['demo']);
    expect(directPrompts.prompts.map((p) => p.id)).toEqual(['plan']);
    expect(directPrompts.enabled).toEqual(['cursor', 'kiro']);
    expect(directAgents.agents.map((a) => a.name)).toEqual(['scout']);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const reads = createReadServices({ home, root, doctor: () => doctorReport(root), acp: acpEnabled });
    const stopped = runServer(container, { home, appVersion: 'test', reads });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(await readPrompts()).toEqual(directPrompts);
      expect(await readAgents()).toEqual(directAgents);
      expect(await readToolsData()).toEqual(directTools);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });
});
