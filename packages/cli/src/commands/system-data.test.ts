import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeDatabase, formatDetected, osLabel, readMachineFacts, readSystemCore, registryCounts, specLabel } from './system-data.js';

const roots: string[] = [];

function temp(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-system-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('system facts', () => {
  it('label the operating system and count the registry', () => {
    expect(osLabel('darwin')).toBe('macOS');
    expect(osLabel('win32')).toBe('Windows');
    expect(osLabel('freebsd')).toBe('freebsd');
    expect(registryCounts({ rules: [1, 2], skills: [], prompts: [1] })).toBe('2 rules · 0 skills · 1 prompts');
  });

  it('read the spec version from the draft marker', () => {
    expect(specLabel('# Spec\nDraft v0.4 notes')).toBe('docs/spec-phase0.md v0.4');
    expect(specLabel('# Spec')).toBe('docs/spec-phase0.md');
  });

  it('format the detection time in local time with padding', () => {
    expect(formatDetected(new Date(2026, 0, 2, 3, 4))).toBe('2026-01-02 03:04');
  });

  it('describe the database file: missing, then size and no WAL', () => {
    const dir = temp();
    const file = path.join(dir, 'acc.db');
    expect(describeDatabase(file)).toBeNull();
    writeFileSync(file, Buffer.alloc(100));
    expect(describeDatabase(file)).toBe('SQLite · 1 KB');
  });

  it('read the machine from machine.yaml, or null before acc init', () => {
    const dir = temp();
    expect(readMachineFacts(dir)).toBeNull();
    writeFileSync(path.join(dir, 'machine.yaml'), 'machineId: m-1\nhostname: box.local\nplatform: darwin\n');
    expect(readMachineFacts(dir)).toMatchObject({ machineId: 'm-1', hostname: 'box.local', node: process.versions.node });
    expect(readMachineFacts(dir)?.os).toContain('macOS · darwin');
    writeFileSync(path.join(dir, 'machine.yaml'), 'hostname: x\n');
    expect(readMachineFacts(dir)).toBeNull();
  });

  it('degrade to empty facts without a registry', () => {
    const home = temp();
    const root = temp();
    const data = readSystemCore({ version: '9.9.9', home, root });
    expect(data).toMatchObject({
      dbInfo: null,
      registryPath: null,
      registryContents: [],
      counts: null,
      machine: null,
      version: '9.9.9',
      rulesVersion: null,
      spec: null,
    });
    expect(data.dbPath.endsWith('acc.db')).toBe(true);
  });

  it('list registry folders and the MCP server file', () => {
    const home = temp();
    const root = temp();
    mkdirSync(path.join(root, 'registry', 'rules'), { recursive: true });
    mkdirSync(path.join(root, 'registry', 'mcp'), { recursive: true });
    writeFileSync(path.join(root, 'registry', 'mcp', 'servers.yaml'), '');
    const data = readSystemCore({ version: '1', home, root });
    expect(data.registryContents.sort()).toEqual(['mcp/servers.yaml', 'rules/']);
  });
});
