import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { YamlRegionConflict, hermesHome, materialize, mergeYamlRegion, removeYamlRegion, yamlEntryNames, type OutputFile } from '../index.js';

const ENTRY = 'agent-control-center:\n  command: "/usr/bin/node"\n  args: ["/x/acc.js", "mcp", "serve"]';

describe('mergeYamlRegion', () => {
  it('appends the key and a marked region to a file without it, keeping every comment', () => {
    const next = mergeYamlRegion('# my Hermes config\nmodel: x/y   # default\n', 'mcp_servers', ENTRY);
    expect(next.startsWith('# my Hermes config\nmodel: x/y   # default\n')).toBe(true);
    expect(parse(next)).toMatchObject({
      model: 'x/y',
      mcp_servers: { 'agent-control-center': { command: '/usr/bin/node', args: ['/x/acc.js', 'mcp', 'serve'] } },
    });
  });

  it('writes a file of its own for an empty one', () => {
    expect(parse(mergeYamlRegion('', 'mcp_servers', ENTRY))).toMatchObject({ mcp_servers: { 'agent-control-center': { command: '/usr/bin/node' } } });
  });

  it("inserts into the user's mcp_servers block with the indentation the user uses, next to their servers", () => {
    const existing = 'mcp_servers:\n    github:\n        command: npx\n        args: ["-y", "server-github"]\nagent:\n  x: 1\n';
    const next = mergeYamlRegion(existing, 'mcp_servers', ENTRY);
    const parsed = parse(next) as { mcp_servers: Record<string, unknown>; agent: unknown };
    expect(Object.keys(parsed.mcp_servers).sort()).toEqual(['agent-control-center', 'github']);
    expect(parsed.agent).toEqual({ x: 1 });
    expect(next).toContain('    # >>> agent-control-center\n    agent-control-center:\n      command');
  });

  it('replaces its own region in place, changes nothing the second time, and leaves what is after it', () => {
    const once = mergeYamlRegion(
      'mcp_servers:\n  # >>> agent-control-center\n  old: {}\n  # <<< agent-control-center\n  other:\n    command: x\n',
      'mcp_servers',
      ENTRY
    );
    expect(parse(once)).toMatchObject({ mcp_servers: { 'agent-control-center': { command: '/usr/bin/node' }, other: { command: 'x' } } });
    expect(once).not.toContain('old:');
    expect(mergeYamlRegion(once, 'mcp_servers', ENTRY)).toBe(once);
  });

  it('fills an empty mapping and keeps a trailing comment of the key line', () => {
    for (const empty of ['mcp_servers: {}', 'mcp_servers: null', 'mcp_servers: ~ # none yet', 'mcp_servers:']) {
      const next = mergeYamlRegion(`${empty}\nother: 1\n`, 'mcp_servers', ENTRY);
      expect(parse(next)).toMatchObject({ other: 1, mcp_servers: { 'agent-control-center': { command: '/usr/bin/node' } } });
      if (empty.includes('#')) expect(next).toContain('mcp_servers: # none yet');
    }
  });

  it('keeps CRLF line endings', () => {
    const next = mergeYamlRegion('a: 1\r\nmcp_servers:\r\n  x:\r\n    command: y\r\n', 'mcp_servers', ENTRY);
    expect(next.split('\r\n').length).toBeGreaterThan(5);
    expect(next.replace(/\r\n/g, '')).not.toContain('\n');
    expect(parse(next)).toMatchObject({ a: 1, mcp_servers: { x: { command: 'y' }, 'agent-control-center': { command: '/usr/bin/node' } } });
  });

  it('refuses a file it cannot edit safely, and says why', () => {
    expect(() => mergeYamlRegion('mcp_servers: {a: {command: x}}\n', 'mcp_servers', ENTRY)).toThrow(YamlRegionConflict);
    expect(() => mergeYamlRegion('mcp_servers:\n  agent-control-center:\n    command: mine\n', 'mcp_servers', ENTRY)).toThrow(/did not write/);
    expect(() => mergeYamlRegion('mcp_servers:\n  # >>> agent-control-center\n  x: 1\n', 'mcp_servers', ENTRY)).toThrow(/not closed/);
  });

  it('is what `materialize` does for a yaml-region file', () => {
    const file: OutputFile = { path: 'config.yaml', scope: 'user', targetId: 'hermes', format: 'yaml-region', mergeKey: 'mcp_servers', content: ENTRY };
    expect(parse(materialize('a: 1\n', file))).toMatchObject({ a: 1, mcp_servers: { 'agent-control-center': { command: '/usr/bin/node' } } });
  });

  it('preserves bytes outside an existing region and refuses an invalid MCP entry', () => {
    const file: OutputFile = { path: 'config.yaml', scope: 'user', targetId: 'hermes', format: 'yaml-region', mergeKey: 'mcp_servers', content: ENTRY };
    const prefix = '# Hermes\r\nmodel: x\nmcp_servers:\r\n';
    const suffix = '\r\nother: true';
    const original = `${prefix}  # >>> agent-control-center\n  agent-control-center:\n    command: old\n  # <<< agent-control-center${suffix}`;
    const next = materialize(original, file);
    expect(next.startsWith(prefix)).toBe(true);
    expect(next.endsWith(suffix)).toBe(true);
    expect(() => materialize(original, { ...file, content: 'agent-control-center:\n  args: [mcp, serve]' })).toThrow(/invalid MCP entry/);
  });
});

describe('hermesHome', () => {
  it('is HERMES_HOME, else %LOCALAPPDATA%\\hermes on Windows, else ~/.hermes, and <home>/.hermes for an injected home', () => {
    expect(hermesHome({ env: { HERMES_HOME: '/data/hermes' } })).toBe('/data/hermes');
    expect(hermesHome({ env: { LOCALAPPDATA: 'C:\\L' }, platform: 'win32' })).toMatch(/hermes$/);
    expect(hermesHome({ env: {}, platform: 'linux' })).toMatch(/\.hermes$/);
    expect(hermesHome({ home: '/h', env: { HERMES_HOME: '/data/hermes' } })).toMatch(/[\\/]h[\\/]\.hermes$/);
  });
});

const HOOKS = [
  'post_tool_call:',
  '  - command: "node /h/.acc/bin/acc-hook.mjs hermes post_tool_call"',
  '    timeout: 5',
  'pre_llm_call:',
  '  - command: "node /h/.acc/bin/acc-hook.mjs hermes pre_llm_call"',
  '    timeout: 5',
].join('\n');
const HOOK_EVENTS = yamlEntryNames(HOOKS);
const LABEL = 'acc-hermes-hooks';
const merge = (existing: string): string => mergeYamlRegion(existing, 'hooks', HOOKS, HOOK_EVENTS, LABEL);

describe('yamlEntryNames', () => {
  it('lists the top-level keys only', () => {
    expect(HOOK_EVENTS).toEqual(['post_tool_call', 'pre_llm_call']);
    expect(yamlEntryNames(ENTRY)).toEqual(['agent-control-center']);
  });
});

describe('mergeYamlRegion for the Hermes hooks block', () => {
  it('adds `hooks:` to a plain file and keeps every byte before it', () => {
    const plain = '# my config\nmodel: x/y   # default\nagent:\n  max_turns: 10\n';
    const next = merge(plain);
    expect(next.startsWith(plain)).toBe(true);
    const parsed = parse(next) as { model: string; hooks: Record<string, { command: string; timeout: number }[]> };
    expect(parsed.model).toBe('x/y');
    expect(parsed.hooks.post_tool_call).toEqual([{ command: 'node /h/.acc/bin/acc-hook.mjs hermes post_tool_call', timeout: 5 }]);
    expect(Object.keys(parsed.hooks)).toEqual(['post_tool_call', 'pre_llm_call']);
    expect(merge(next)).toBe(next);
  });

  it('writes a file of its own for an empty one', () => {
    expect(Object.keys((parse(merge('')) as { hooks: object }).hooks)).toEqual(['post_tool_call', 'pre_llm_call']);
  });

  it("goes into the user's own hooks block, next to their events and `outbound`, with their indentation", () => {
    const existing = [
      'hooks:',
      '    subagent_stop:',
      '        - command: ~/.hermes/agent-hooks/log.sh',
      '    outbound:',
      '        - url: https://example.com/x',
      '          events: [on_session_end]',
      'hooks_auto_accept: false',
      '',
    ].join('\n');
    const next = merge(existing);
    const parsed = parse(next) as { hooks: Record<string, unknown>; hooks_auto_accept: boolean };
    expect(Object.keys(parsed.hooks).sort()).toEqual(['outbound', 'post_tool_call', 'pre_llm_call', 'subagent_stop']);
    expect(parsed.hooks_auto_accept).toBe(false);
    expect(next).toContain('    # >>> acc-hermes-hooks\n    post_tool_call:\n      - command');
    expect(removeYamlRegion(next, 'hooks', LABEL)).toBe(existing);
  });

  it('refuses when the user already has one of the events: a second key would break the file', () => {
    expect(() => merge('hooks:\n  post_tool_call:\n    - command: ~/mine.sh\n')).toThrow(/already has an `post_tool_call` entry/);
    expect(() => merge("hooks:\n  'pre_llm_call':\n    - command: ~/mine.sh\n")).toThrow(YamlRegionConflict);
    expect(() => merge('hooks: {post_tool_call: []}\n')).toThrow(/not a block mapping/);
    expect(() => merge('hooks:\n  # >>> acc-hermes-hooks\n  x: 1\n')).toThrow(/not closed/);
  });

  it('fills an empty hooks key', () => {
    for (const empty of ['hooks: {}', 'hooks: null', 'hooks:', 'hooks: ~ # none']) {
      const parsed = parse(merge(`${empty}\nother: 1\n`)) as { other: number; hooks: object };
      expect(parsed.other).toBe(1);
      expect(Object.keys(parsed.hooks)).toEqual(['post_tool_call', 'pre_llm_call']);
    }
  });

  it('does not mistake hooks_auto_accept for the hooks key', () => {
    const next = merge('hooks_auto_accept: true\n');
    expect(next).toContain('hooks_auto_accept: true\n');
    expect(parse(next)).toMatchObject({ hooks_auto_accept: true, hooks: { post_tool_call: [{ timeout: 5 }] } });
  });

  it('keeps CRLF line endings', () => {
    const next = merge('a: 1\r\nhooks:\r\n  x:\r\n    - command: y\r\n');
    expect(next.replace(/\r\n/g, '')).not.toContain('\n');
    expect(Object.keys((parse(next) as { hooks: object }).hooks).sort()).toEqual(['post_tool_call', 'pre_llm_call', 'x']);
    expect(removeYamlRegion(next, 'hooks', LABEL)).toBe('a: 1\r\nhooks:\r\n  x:\r\n    - command: y\r\n');
  });

  it('lives next to the MCP region in one file, and each is replaced on its own', () => {
    const base = '# cfg\nmodel: m\n';
    const withMcp = mergeYamlRegion(base, 'mcp_servers', ENTRY);
    const both = merge(withMcp);
    const parsed = parse(both) as { mcp_servers: Record<string, unknown>; hooks: Record<string, unknown> };
    expect(Object.keys(parsed.mcp_servers)).toEqual(['agent-control-center']);
    expect(Object.keys(parsed.hooks)).toEqual(['post_tool_call', 'pre_llm_call']);
    // Changing the MCP entry again leaves the hooks region alone, and the other way round.
    const mcp2 = mergeYamlRegion(both, 'mcp_servers', ENTRY.replace('/usr/bin/node', '/opt/node'));
    expect(mcp2).toContain('/opt/node');
    expect(mcp2.split('# >>> acc-hermes-hooks')[1]).toBe(both.split('# >>> acc-hermes-hooks')[1]);
    const hooks2 = mergeYamlRegion(both, 'hooks', HOOKS.replace('timeout: 5', 'timeout: 7'), HOOK_EVENTS, LABEL);
    expect(hooks2.split('# <<< agent-control-center')[0]).toBe(both.split('# <<< agent-control-center')[0]);
    expect(hooks2).toContain('timeout: 7');
  });

  it('is what `materialize` does for a yaml-region file with a label', () => {
    const file: OutputFile = {
      path: 'config.yaml',
      scope: 'user',
      targetId: 'hermes',
      format: 'yaml-region',
      mergeKey: 'hooks',
      regionLabel: LABEL,
      content: HOOKS,
    };
    expect(parse(materialize('a: 1\n', file))).toMatchObject({ a: 1, hooks: { pre_llm_call: [{ timeout: 5 }] } });
  });
});

describe('removeYamlRegion', () => {
  it('gives back the original bytes when ACC added the hooks key itself', () => {
    for (const original of ['# my config\nmodel: x\n', 'a: 1\nb:\n  - c\n', 'only: comment # x\n']) {
      expect(removeYamlRegion(merge(original), 'hooks', LABEL, true)).toBe(original);
    }
    expect(removeYamlRegion(merge(''), 'hooks', LABEL, true)).toBe('');
  });

  it('keeps an empty `hooks:` key the user had, and returns null when there is no region', () => {
    expect(removeYamlRegion(merge('hooks:\nother: 1\n'), 'hooks', LABEL, false)).toBe('hooks:\nother: 1\n');
    expect(removeYamlRegion('a: 1\n', 'hooks', LABEL, true)).toBeNull();
    expect(removeYamlRegion('hooks:\n  # >>> acc-hermes-hooks\n  x: 1\n', 'hooks', LABEL, true)).toBeNull();
  });

  it('only takes out its own region, not the MCP one', () => {
    const both = merge(mergeYamlRegion('model: m\n', 'mcp_servers', ENTRY));
    const left = removeYamlRegion(both, 'hooks', LABEL, true)!;
    expect(left).toBe(mergeYamlRegion('model: m\n', 'mcp_servers', ENTRY));
    expect(parse(left)).toMatchObject({ mcp_servers: { 'agent-control-center': { command: '/usr/bin/node' } } });
  });
});
