import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { YamlRegionConflict, hermesHome, materialize, mergeYamlRegion, type OutputFile } from '../index.js';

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
});

describe('hermesHome', () => {
  it('is HERMES_HOME, else %LOCALAPPDATA%\\hermes on Windows, else ~/.hermes, and <home>/.hermes for an injected home', () => {
    expect(hermesHome({ env: { HERMES_HOME: '/data/hermes' } })).toBe('/data/hermes');
    expect(hermesHome({ env: { LOCALAPPDATA: 'C:\\L' }, platform: 'win32' })).toMatch(/hermes$/);
    expect(hermesHome({ env: {}, platform: 'linux' })).toMatch(/\.hermes$/);
    expect(hermesHome({ home: '/h', env: { HERMES_HOME: '/data/hermes' } })).toMatch(/[\\/]h[\\/]\.hermes$/);
  });
});
