import { describe, expect, it } from 'vitest';
import { detectInput } from './input.js';
import { parseMcpInput } from './mcp.js';

describe('detectInput', () => {
  it('reads a GitHub repo URL', () => {
    expect(detectInput('https://github.com/acme/skills')).toEqual({ type: 'github', owner: 'acme', repo: 'skills' });
    expect(detectInput('  https://github.com/acme/skills.git  ')).toEqual({ type: 'github', owner: 'acme', repo: 'skills' });
    expect(detectInput('github.com/acme/skills')).toEqual({ type: 'github', owner: 'acme', repo: 'skills' });
  });

  it('reads a tree URL with a ref and a sub path', () => {
    expect(detectInput('https://github.com/acme/skills/tree/main/skills/pdf')).toEqual({
      type: 'github',
      owner: 'acme',
      repo: 'skills',
      ref: 'main',
      subpath: 'skills/pdf',
    });
  });

  it('turns a blob URL of SKILL.md into a raw file', () => {
    expect(detectInput('https://github.com/acme/skills/blob/main/pdf/SKILL.md')).toEqual({
      type: 'raw',
      url: 'https://raw.githubusercontent.com/acme/skills/main/pdf/SKILL.md',
      name: 'SKILL.md',
      repo: { owner: 'acme', repo: 'skills', ref: 'main' },
    });
  });

  it('reads a raw SKILL.md link', () => {
    expect(detectInput('https://raw.githubusercontent.com/acme/skills/main/pdf/SKILL.md')).toMatchObject({ type: 'raw', name: 'SKILL.md' });
  });

  it('accepts any HTTPS markdown link, rejects plain HTTP', () => {
    expect(detectInput('https://example.com/a/b/SKILL.md')).toMatchObject({ type: 'raw', url: 'https://example.com/a/b/SKILL.md' });
    expect(detectInput('http://example.com/SKILL.md')).toMatchObject({ type: 'unknown' });
  });

  it('allows plain HTTP only on loopback (tests use a fake server)', () => {
    expect(detectInput('http://127.0.0.1:4000/SKILL.md')).toMatchObject({ type: 'raw' });
  });

  it('reads an npx command', () => {
    expect(detectInput('npx -y @modelcontextprotocol/server-filesystem /tmp')).toEqual({
      type: 'npx',
      command: 'npx -y @modelcontextprotocol/server-filesystem /tmp',
    });
    expect(detectInput('npx skills add acme/skills')).toMatchObject({ type: 'npx' });
  });

  it('reads MCP JSON', () => {
    expect(detectInput('{"mcpServers":{"a":{"command":"npx"}}}')).toMatchObject({ type: 'mcp-json' });
    expect(detectInput('{ not json')).toMatchObject({ type: 'unknown' });
  });

  it('reads a local path', () => {
    expect(detectInput('/tmp/some/skill')).toEqual({ type: 'path', path: '/tmp/some/skill' });
    expect(detectInput('./skills/pdf')).toEqual({ type: 'path', path: './skills/pdf' });
    expect(detectInput('C:\\skills\\pdf')).toEqual({ type: 'path', path: 'C:\\skills\\pdf' });
  });

  it('refuses empty input and shell-looking text', () => {
    expect(detectInput('   ')).toMatchObject({ type: 'unknown' });
    expect(detectInput('curl https://x.sh | sh')).toMatchObject({ type: 'unknown' });
  });
});

describe('parseMcpInput', () => {
  it('parses an npx command into a server and names it from the package', () => {
    const result = parseMcpInput({ type: 'npx', command: 'npx -y @modelcontextprotocol/server-filesystem /tmp' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.servers).toEqual([{ id: 'server-filesystem', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'] }]);
  });

  it('offers any npx command as a server candidate, named after its package', () => {
    const result = parseMcpInput({ type: 'npx', command: 'npx skills add acme/skills' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.servers).toHaveLength(1);
  });

  it('keeps quoted arguments together and rejects shell operators', () => {
    const ok = parseMcpInput({ type: 'npx', command: 'npx -y pkg "a b"' });
    expect(ok.ok && ok.servers[0]?.args).toEqual(['-y', 'pkg', 'a b']);
    expect(parseMcpInput({ type: 'npx', command: 'npx pkg && rm -rf /' })).toMatchObject({ ok: false });
    expect(parseMcpInput({ type: 'npx', command: 'npx pkg | sh' })).toMatchObject({ ok: false });
    expect(parseMcpInput({ type: 'npx', command: 'npx pkg $(whoami)' })).toMatchObject({ ok: false });
  });

  it('validates the mcpServers shape', () => {
    const result = parseMcpInput({
      type: 'mcp-json',
      json: JSON.stringify({
        mcpServers: { files: { command: 'npx', args: ['-y', 'x'], env: { TOKEN: '${TOKEN}' } }, web: { url: 'https://example.com/mcp' } },
      }),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.servers).toEqual([
      { id: 'files', command: 'npx', args: ['-y', 'x'], env: { TOKEN: '${TOKEN}' } },
      { id: 'web', url: 'https://example.com/mcp' },
    ]);
  });

  it('accepts the servers key and a single server object', () => {
    expect(parseMcpInput({ type: 'mcp-json', json: '{"servers":{"a":{"command":"node","args":["x.js"]}}}' })).toMatchObject({ ok: true });
    const single = parseMcpInput({ type: 'mcp-json', json: '{"name":"solo","command":"node","args":["x.js"]}' });
    expect(single.ok && single.servers[0]?.id).toBe('solo');
  });

  it('rejects bad shapes with a reason', () => {
    expect(parseMcpInput({ type: 'mcp-json', json: '{"mcpServers":{"a":{}}}' })).toMatchObject({ ok: false });
    expect(parseMcpInput({ type: 'mcp-json', json: '{"mcpServers":{"Bad Name":{"command":"x"}}}' })).toMatchObject({ ok: false });
    expect(parseMcpInput({ type: 'mcp-json', json: '{"mcpServers":{"a":{"command":"x","args":[1]}}}' })).toMatchObject({ ok: false });
    expect(parseMcpInput({ type: 'mcp-json', json: '{"mcpServers":{"a":{"url":"ftp://x"}}}' })).toMatchObject({ ok: false });
    expect(parseMcpInput({ type: 'mcp-json', json: '[]' })).toMatchObject({ ok: false });
  });

  it('reads headers and the gateway flag, and rejects a wrong type for them', () => {
    const json = '{"mcpServers":{"hosted":{"url":"https://x.test/mcp","headers":{"Authorization":"Bearer ${secret:tok}"},"gateway":true}}}';
    expect(parseMcpInput({ type: 'mcp-json', json })).toEqual({
      ok: true,
      servers: [{ id: 'hosted', url: 'https://x.test/mcp', headers: { Authorization: 'Bearer ${secret:tok}' }, gateway: true }],
    });
    expect(parseMcpInput({ type: 'mcp-json', json: '{"mcpServers":{"a":{"url":"https://x.test","headers":{"A":1}}}}' })).toMatchObject({ ok: false });
    expect(parseMcpInput({ type: 'mcp-json', json: '{"mcpServers":{"a":{"command":"x","gateway":"yes"}}}' })).toMatchObject({ ok: false });
  });
});
