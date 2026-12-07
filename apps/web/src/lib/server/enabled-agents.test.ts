import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readEnabledAgents, readEnabledTargetIds, readEnabledTargets } from './enabled-agents';
import { readMcpData, readTargetsData } from './integrations';

const saved = { home: process.env.ACC_HOME, root: process.env.ACC_ROOT };
const BASE = 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local }\n';
const TARGET = (id: string, enabled: boolean) => `  - { id: ${id}, use: builtin:${id}, enabled: ${enabled} }\n`;

/** A registry root whose acc.config.yaml switches on exactly `on`. The adapters are the real ones of this repo. */
function setup(on: string[]): void {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-enabled-root-')));
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-enabled-home-')));
  mkdirSync(path.join(root, 'registry', 'mcp'), { recursive: true });
  const ids = ['cursor', 'kiro', 'agents-md', 'claude-code', 'codex', 'hermes'];
  writeFileSync(path.join(root, 'acc.config.yaml'), `${BASE}targets:\n${ids.map((id) => TARGET(id, on.includes(id))).join('')}`);
  writeFileSync(path.join(root, 'registry', 'mcp', 'servers.yaml'), 'servers:\n  codegraph:\n    command: codegraph\n');
  symlinkSync(path.join(process.cwd(), 'packages'), path.join(root, 'packages'), 'junction');
  writeFileSync(path.join(home, 'machine.yaml'), `machineId: m1\nmemberId: me\nplatform: darwin\nhostname: h\naccPath: ${root}\n`);
  process.env.ACC_HOME = home;
  process.env.ACC_ROOT = root;
}

afterEach(() => {
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
  if (saved.root === undefined) delete process.env.ACC_ROOT;
  else process.env.ACC_ROOT = saved.root;
});

describe('what the dashboard reads as enabled', () => {
  it('is the targets switched on in acc.config.yaml, with agents-md an adapter and not a tool', () => {
    setup(['hermes', 'cursor', 'agents-md']);
    expect(readEnabledTargets()).toEqual(['cursor', 'agents-md', 'hermes']);
    expect(readEnabledTargetIds()).toEqual(['cursor', 'agents-md', 'hermes']);
    expect(readEnabledAgents()).toEqual(['cursor', 'hermes']);
  });

  it('has no tool until Hermes is switched on, and then lists it', () => {
    setup(['cursor', 'kiro']);
    expect(readEnabledAgents()).toEqual(['cursor', 'kiro']);
    setup(['cursor', 'kiro', 'hermes']);
    expect(readEnabledAgents()).toEqual(['cursor', 'kiro', 'hermes']);
  });

  it('is empty when the config cannot be read', () => {
    setup(['cursor']);
    process.env.ACC_ROOT = path.join(tmpdir(), 'acc-web-enabled-missing');
    expect(readEnabledTargets()).toEqual([]);
  });
});

describe('screens that list adapters', () => {
  it('draws an MCP column and a hook row for the adapters that are on, and nothing for the rest', async () => {
    setup(['cursor', 'hermes']);
    const mcp = await readMcpData();
    expect(mcp.adapters.map((adapter) => adapter.name)).toEqual(['Cursor', 'Hermes']);
    expect(mcp.servers.every((server) => server.delivery.length === 2)).toBe(true);
    expect(mcp.hookAdapters.map((adapter) => adapter.name)).toEqual(['Cursor']);
  });

  it('keeps every adapter on the Targets cards, where it is switched, and gives the sync matrix a column only to the ones that are on', async () => {
    setup(['kiro', 'codex']);
    const data = await readTargetsData();
    expect(data.cards.map((card) => card.id)).toEqual(['cursor', 'kiro', 'agents-md', 'claude-code', 'codex', 'hermes']);
    expect(data.cards.filter((card) => card.enabled).map((card) => card.id)).toEqual(['kiro', 'codex']);
    expect(data.matrix.columns.map((column) => column.id)).toEqual(['kiro', 'codex']);
    expect(data.cards.find((card) => card.id === 'hermes')).toMatchObject({ name: 'Hermes Agent', offByDefault: true, enabled: false });
  });
});

describe('the Agents page picker', () => {
  it('offers the tools that are on, Hermes only once it is on, and says why one cannot start', async () => {
    const { readAgentsPage } = await import('@/features/console/server/agents');
    setup(['kiro', 'hermes']);
    writeFileSync(
      path.join(process.env.ACC_HOME!, 'machine.yaml'),
      `machineId: m1\nmemberId: me\nplatform: darwin\nhostname: h\naccPath: ${process.env.ACC_ROOT}\nexperimental:\n  acp: true\n`
    );
    const oldPath = process.env.PATH;
    process.env.PATH = '/nonexistent';
    try {
      const page = await readAgentsPage();
      expect(page.enabled).toBe(true);
      expect(page.agents.map((agent) => agent.id)).toEqual(['kiro', 'hermes']);
      expect(page.agents.find((agent) => agent.id === 'hermes')).toMatchObject({ label: 'Hermes Agent', untested: true });
      expect(page.agents.find((agent) => agent.id === 'hermes')?.problem).toMatch(/not installed[\s\S]*hermes-agent\.nousresearch\.com/);
      setup(['kiro']);
      writeFileSync(
        path.join(process.env.ACC_HOME!, 'machine.yaml'),
        `machineId: m1\nmemberId: me\nplatform: darwin\nhostname: h\naccPath: ${process.env.ACC_ROOT}\nexperimental:\n  acp: true\n`
      );
      expect((await readAgentsPage()).agents.map((agent) => agent.id)).toEqual(['kiro']);
    } finally {
      process.env.PATH = oldPath;
    }
  });
});
