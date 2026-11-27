import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initAcc, removeOldMcpKey } from './engine.js';
import { syncUser } from './userInstall.js';

const previous = process.env.ACC_HOME;

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

function setup(): { home: string; accHome: string } {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-uhome-'));
  const accHome = mkdtempSync(path.join(tmpdir(), 'acc-uacc-'));
  process.env.ACC_HOME = accHome;
  initAcc(process.cwd());
  return { home, accHome };
}

function json(file: string): { mcpServers: Record<string, { args?: string[] }> } {
  return JSON.parse(readFileSync(file, 'utf8')) as { mcpServers: Record<string, { args?: string[] }> };
}

describe('syncUser', () => {
  it('writes one MCP entry without --workspace and the handoff rule for Cursor and Kiro, then leaves unchanged files alone', () => {
    const { home } = setup();
    mkdirSync(path.join(home, '.cursor'), { recursive: true });
    writeFileSync(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
    syncUser({ home, accRoot: process.cwd() });
    for (const file of ['.cursor/mcp.json', '.kiro/settings/mcp.json']) {
      const parsed = json(path.join(home, ...file.split('/')));
      expect(parsed.mcpServers['agent-control-center']?.args).toContain('serve');
      expect(parsed.mcpServers['agent-control-center']?.args).not.toContain('--workspace');
    }
    expect(json(path.join(home, '.cursor', 'mcp.json')).mcpServers.other).toBeDefined();
    expect(readFileSync(path.join(home, '.kiro', 'steering', 'acc-session-handoff.md'), 'utf8')).toContain('agent-control-center MCP tool');
    expect(existsSync(path.join(home, '.cursor', 'skills', 'acc-session-handoff', 'SKILL.md'))).toBe(true);
    const again = syncUser({ home, accRoot: process.cwd() });
    expect(again.every((action) => action.status === 'unchanged')).toBe(true);
  });

  it('writes nothing on a dry run', () => {
    const { home } = setup();
    expect(syncUser({ home, accRoot: process.cwd(), dryRun: true }).length).toBeGreaterThan(0);
    expect(existsSync(path.join(home, '.cursor'))).toBe(false);
  });

  it('drops the old `acc` entry, keeps a backup outside the folder, and keeps entries that are not ACC', () => {
    const { home, accHome } = setup();
    const file = path.join(home, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ mcpServers: { acc: { command: 'node', args: ['/x/acc.js', 'mcp', 'serve', '--workspace', 'a'] }, keep: { command: 'y' } } })
    );
    const actions = syncUser({ home, accRoot: process.cwd(), targets: ['cursor'] });
    expect(actions.some((action) => action.status === 'removed-old-key')).toBe(true);
    const parsed = json(file);
    expect(parsed.mcpServers.acc).toBeUndefined();
    expect(parsed.mcpServers.keep).toBeDefined();
    expect(existsSync(path.join(accHome, 'backups'))).toBe(true);
    const foreign = path.join(home, 'foreign.json');
    writeFileSync(foreign, JSON.stringify({ mcpServers: { acc: { command: 'something-else' } } }));
    expect(removeOldMcpKey(foreign)).toBe(false);
  });
});
