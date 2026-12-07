import { describe, expect, it } from 'vitest';
import { AGENTS, CLAUDE_ACP, CODEX_ACP, agentForTarget, needsShell, resolveAgent } from './registry.js';

describe('agent registry', () => {
  it('lists Kiro, Cursor, Claude Code and Codex', () => {
    expect(Object.keys(AGENTS)).toEqual(['kiro', 'cursor', 'claude', 'codex']);
    expect(Object.values(AGENTS).map((a) => a.untested ?? false)).toEqual([false, false, true, true]);
  });

  it('starts the adapters from an exact version, never from latest', () => {
    for (const [id, pin] of [
      ['claude', CLAUDE_ACP],
      ['codex', CODEX_ACP],
    ] as const) {
      const resolved = resolveAgent(id, { PATH: process.env.PATH });
      expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(resolved.command).toMatch(/npm(\.cmd)?$/i);
      expect(resolved.args).toEqual(['exec', '--yes', '--loglevel=error', `--package=${pin.name}@${pin.version}`, '--', pin.bin]);
      expect(resolved.args.join(' ')).not.toMatch(/latest|@\^|@~/);
    }
  });

  it('finds npm.cmd through PATHEXT on Windows and starts it through a shell', () => {
    const npm = 'C:\\node\\npm.CMD';
    const resolved = resolveAgent('claude', { Path: 'C:\\other;C:\\node', PATHEXT: '.EXE;.CMD' }, { platform: 'win32', canRun: (f) => f === npm });
    expect(resolved.command).toBe(npm);
    expect(needsShell(resolved.command, 'win32')).toBe(true);
    expect(needsShell(resolved.command, 'darwin')).toBe(false);
    expect(needsShell('C:\\node\\node.exe', 'win32')).toBe(false);
  });

  it('says what is missing when npm is not on the PATH', () => {
    expect(() => resolveAgent('claude', { PATH: '/nonexistent' })).toThrow(/needs npm on the PATH.*claude-agent-acp@0\.114\.0/);
  });

  it('lets ACC_ACP_<ID> replace the command', () => {
    expect(resolveAgent('codex', { ACC_ACP_CODEX: '/bin/echo acp' })).toMatchObject({ command: '/bin/echo', args: ['acp'] });
  });

  it('maps a session target back to its agent', () => {
    expect(agentForTarget('claude-code')).toBe('claude');
    expect(agentForTarget('codex')).toBe('codex');
    expect(agentForTarget('kiro')).toBe('kiro');
    expect(agentForTarget('windsurf')).toBeUndefined();
  });
});
