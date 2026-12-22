import { importGateway } from './gateway-import.js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { gatewayCommand, gatewayDiagnostics } from './gateway.js';
import { readGatewayPolicy } from '@acc/core';

it('sets, lists and validates private gateway policy and filters calls', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-policy-'));
  vi.stubEnv('ACC_HOME', home);
  try {
    const run = (args: string) => gatewayCommand(args.split(' '));
    expect(run('policy list')).toContain('write: ask');
    run('policy set missing/* deny');
    run('policy set missing/x allow --workspace app');
    expect(readGatewayPolicy(home)).toMatchObject({
      servers: { missing: { tools: { '*': 'deny' } } },
      workspaces: { app: { servers: { missing: { tools: { x: 'allow' } } } } },
    });
    expect(run('policy list --workspace app')).toContain('x: allow');
    expect(gatewayDiagnostics(process.cwd(), true)).toContain('Unknown gateway server missing');
    expect(JSON.parse(run('calls --since 7d --workspace app'))).toEqual([]);
    for (const bad of ['calls --since x', 'policy set a allow', 'policy set a/b on', 'policy set a/b allow --workspace', 'policy set a/b allow --workspac app'])
      expect(() => run(bad)).toThrow();
    writeFileSync(path.join(home, 'gateway/policy.yaml'), 'defaults: {write: bogus}');
    expect(readGatewayPolicy(home)).toBeNull();
    expect(gatewayDiagnostics(process.cwd(), false)[0]).toContain('Invalid');
    expect(() => run('policy set a/b allow')).toThrow('Invalid');
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});

it('imports untracked servers safely and refuses removal from tracked files', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-import-'));
  vi.stubEnv('ACC_HOME', home);
  try {
    const repo = path.join(home, 'repo');
    mkdirSync(path.join(repo, '.cursor'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const file = path.join(repo, '.cursor/mcp.json');
    const original = JSON.stringify({
      other: 42,
      mcpServers: { example: { command: 'node', env: { API_TOKEN: 'unique-test-credential' } }, 'agent-control-center': { command: 'acc' } },
    });
    writeFileSync(file, original);
    const args = [repo, '--from', 'cursor', '--remove-originals'];
    expect(await importGateway([...args, '--dry-run'], home)).toContain('planned');
    expect(readFileSync(file, 'utf8')).toBe(original);
    execFileSync('git', ['add', '.cursor/mcp.json'], { cwd: repo });
    expect(await importGateway(args, home)).toContain('tracked-skipped');
    expect(readFileSync(file, 'utf8')).toBe(original);
    execFileSync('git', ['rm', '--cached', '.cursor/mcp.json'], { cwd: repo });
    expect(await importGateway(args, home)).toContain('imported');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ other: 42, mcpServers: { 'agent-control-center': { command: 'acc' } } });
    const library = readFileSync(path.join(home, 'library/mcp/servers.yaml'), 'utf8');
    expect(library).toContain('gateway: true');
    expect(library).not.toContain('unique-test-credential');
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
