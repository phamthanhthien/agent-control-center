import { describe, expect, it } from 'vitest';
import { AGENTS, CLAUDE_ACP, CODEX_ACP, agentForTarget, needsShell, resolveAgent } from './registry.js';

describe('agent registry', () => {
  it('lists Kiro, Cursor, Claude Code, Codex and Hermes Agent', () => {
    expect(Object.keys(AGENTS)).toEqual(['kiro', 'cursor', 'claude', 'codex', 'hermes']);
    expect(Object.values(AGENTS).map((a) => a.untested ?? false)).toEqual([false, false, true, true, true]);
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

  describe('Hermes Agent', () => {
    const on = (...found: string[]) => ({ platform: 'linux' as const, canRun: (file: string) => found.includes(file) });

    it('starts `hermes acp` and checks it with `hermes acp --check`', () => {
      expect(resolveAgent('hermes', { PATH: '/bin' }, on('/bin/hermes'))).toMatchObject({ command: '/bin/hermes', args: ['acp'], check: ['acp', '--check'] });
    });

    it('falls back to the hermes-acp launcher, which checks itself with --check', () => {
      expect(resolveAgent('hermes', { PATH: '/bin' }, on('/bin/hermes-acp'))).toMatchObject({ command: '/bin/hermes-acp', args: [], check: ['--check'] });
    });

    it('finds hermes.exe and hermes.cmd on Windows, and starts a .cmd through a shell', () => {
      const exe = resolveAgent('hermes', { Path: 'C:\\h', PATHEXT: '.EXE;.CMD' }, { platform: 'win32', canRun: (f) => f === 'C:\\h\\hermes.EXE' });
      expect(exe.command).toBe('C:\\h\\hermes.EXE');
      expect(needsShell(exe.command, 'win32')).toBe(false);
      const cmd = resolveAgent('hermes', { Path: 'C:\\h', PATHEXT: '.EXE;.CMD' }, { platform: 'win32', canRun: (f) => f === 'C:\\h\\hermes.CMD' });
      expect(needsShell(cmd.command, 'win32')).toBe(true);
    });

    it('says how to install it when neither command is on the PATH', () => {
      expect(() => resolveAgent('hermes', { PATH: '/nonexistent' })).toThrow(
        /Hermes Agent is not installed: none of hermes, hermes-acp.*hermes-agent\.nousresearch\.com.*hermes acp --setup/s
      );
    });

    it('lets ACC_ACP_HERMES replace the command, with no check', () => {
      const resolved = resolveAgent('hermes', { ACC_ACP_HERMES: '/opt/h/hermes acp' });
      expect(resolved).toMatchObject({ command: '/opt/h/hermes', args: ['acp'] });
      expect(resolved.check).toBeUndefined();
    });

    it('is marked untested and records its sessions under the hermes target', () => {
      expect(AGENTS.hermes).toMatchObject({ label: 'Hermes Agent', target: 'hermes', untested: true });
    });
  });

  it('maps a session target back to its agent', () => {
    expect(agentForTarget('hermes')).toBe('hermes');
    expect(agentForTarget('claude-code')).toBe('claude');
    expect(agentForTarget('codex')).toBe('codex');
    expect(agentForTarget('kiro')).toBe('kiro');
    expect(agentForTarget('windsurf')).toBeUndefined();
  });
});
