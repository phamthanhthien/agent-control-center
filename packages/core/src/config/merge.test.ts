import { describe, expect, it } from 'vitest';
import { editConfigJson, materialize, mergeJsonRecords, parseConfigJson, validateMcpJson, type OutputFile } from '../index.js';

const name = 'agent-control-center';

describe('config merge', () => {
  it('keeps foreign MCP servers and replaces only the managed key', () => {
    const existing = '{"mcpServers":{"figma":{"url":"http://127.0.0.1:3845/mcp"},"acc":{"command":"old"}}}\n';
    const file: OutputFile = {
      path: '.cursor/mcp.json',
      scope: 'workspace',
      targetId: 'cursor',
      format: 'json-merge',
      mergeKey: 'mcpServers',
      content: JSON.stringify({ acc: { command: 'acc', args: ['mcp', 'serve'] } }),
    };
    const next = materialize(existing, file);
    expect(next).toContain('figma');
    expect(next).toContain('"command": "acc"');
    expect(next).not.toContain('"command": "old"');
    expect(mergeJsonRecords('', 'hooks', { sessionStart: [{ command: 'acc sync --quiet' }] })).toContain('sessionStart');
  });

  it('updates owned fields and individual environment variables while keeping personal settings', () => {
    const before = JSON.stringify({
      mcpServers: {
        [name]: {
          url: 'https://old.example/mcp',
          type: 'http',
          env: { OLD: 'one', KEEP: 'two', UPDATE: 'three' },
          autoApprove: ['search'],
          disabledTools: ['edit'],
        },
        mine: { command: 'mine', disabled: true },
      },
      settings: { timeout: 10 },
    });
    const patch = { [name]: { command: 'acc', args: ['mcp', 'serve'], env: { UPDATE: 'new', ADD: 'four' } } };
    const first = mergeJsonRecords(before, 'mcpServers', patch);
    expect(JSON.parse(first).mcpServers[name].url).toBe('https://old.example/mcp');
    const updated = mergeJsonRecords(before, 'mcpServers', patch, { [name]: ['url', 'type', 'env.OLD', 'env.UPDATE', 'autoApprove'] });
    expect(JSON.parse(updated)).toEqual({
      mcpServers: {
        [name]: { ...patch[name], env: { KEEP: 'two', UPDATE: 'new', ADD: 'four' }, autoApprove: ['search'], disabledTools: ['edit'] },
        mine: { command: 'mine', disabled: true },
      },
      settings: { timeout: 10 },
    });
  });

  it('treats undefined as no edit, even for a previously owned field', () => {
    const original = '{"mcpServers":{"agent-control-center":{"command":"acc","args":["keep"],"env":{"A":"keep"}}}}\n';
    const patch = { [name]: { command: 'acc', args: undefined, env: { A: undefined } }, other: undefined };
    expect(mergeJsonRecords(original, 'mcpServers', patch, { [name]: ['args', 'env.A'] })).toBe(original);
    expect(mergeJsonRecords(original, 'mcpServers', { [name]: { env: undefined } }, { [name]: ['env.A'] })).toBe(original);
  });

  it.each(['    ', '\t'])('preserves JSONC comments, CRLF and indentation %j', (indent) => {
    const before = [
      '{',
      `${indent}// keep this comment`,
      `${indent}"mcpServers": {`,
      `${indent.repeat(2)}"mine": { "command": "mine ,}" }, // keep this too`,
      `${indent}},`,
      '}',
      '',
    ].join('\r\n');
    const patch = { [name]: { command: 'acc' } };
    const next = mergeJsonRecords(before, 'mcpServers', patch);
    expect(next).toContain(`\r\n${indent.repeat(3)}"command": "acc"`);
    expect(next).toContain('// keep this comment');
    expect(next).toContain('// keep this too');
    expect(next.replace(/\r\n/g, '')).not.toContain('\n');
    expect(parseConfigJson(next)).toEqual({ mcpServers: { mine: { command: 'mine ,}' }, ...patch } });
    expect(mergeJsonRecords(next, 'mcpServers', patch)).toBe(next);
  });

  it('creates new files with two spaces and LF', () => {
    expect(mergeJsonRecords('', 'mcpServers', { [name]: { command: 'acc' } })).toBe(
      '{\n  "mcpServers": {\n    "agent-control-center": {\n      "command": "acc"\n    }\n  }\n}\n'
    );
  });

  it('preserves comments between servers when removing a legacy entry', () => {
    const before = '{\n  "mcpServers": {\n    "acc": {"command":"acc"},\n    // keep my server\n    "mine": {"command":"mine"},\n  }\n}\n';
    const next = editConfigJson(before, ['mcpServers', 'acc'], undefined);
    expect(next).toContain('// keep my server');
    expect(parseConfigJson(next)).toEqual({ mcpServers: { mine: { command: 'mine' } } });
  });

  it('reports the location of bad JSON and refuses malformed config shapes', () => {
    expect(() => mergeJsonRecords('{\r\n  "mcpServers": [}', 'mcpServers', {})).toThrow(/not valid JSON \(line 2, column \d+\)/);
    expect(() => mergeJsonRecords('{"mcpServers":[]}', 'mcpServers', {})).toThrow('expected a JSON object at mcpServers');
    expect(() => mergeJsonRecords('', 'mcpServers', { [name]: { command: '', args: [123] } })).toThrow(/invalid MCP configuration/);
    expect(() => mergeJsonRecords('', 'mcpServers', { [name]: { url: 'not a URL' } })).toThrow(/invalid MCP configuration/);
    expect(() => mergeJsonRecords('', 'mcpServers', { [name]: { command: 'acc', env: [] } })).toThrow(/expected an MCP environment object/);
    const duplicate = '{"mcpServers":{"acc":{"command":"a"},"acc":{"command":"b"}}}';
    expect(() => mergeJsonRecords(duplicate, 'mcpServers', { acc: { command: 'new' } })).toThrow(/could not safely edit/);
  });

  it('refuses losing top-level keys, changing another server, or removing a personal field from ACC’s entry', () => {
    const from = (text: string): unknown => parseConfigJson(text);
    const before = from('{"keep":true,"mcpServers":{"acc":{"command":"old","disabled":true},"mine":{"command":"mine"}}}');
    expect(() => validateMcpJson(from('{"mcpServers":{}}'), before, {})).toThrow('would remove config key keep');
    expect(() => validateMcpJson(from('{"keep":true,"mcpServers":{"acc":{"command":"acc","disabled":true}}}'), before, { acc: ['command'] })).toThrow(/mine/);
    expect(() => validateMcpJson(from('{"keep":true,"mcpServers":{"acc":{"command":"acc"},"mine":{"command":"mine"}}}'), before, { acc: ['command'] })).toThrow(
      /acc.disabled/
    );
  });

  it('validates the Codex region and preserves surrounding bytes, including CRLF and missing final newline', () => {
    const file: OutputFile = { path: 'config.toml', scope: 'user', targetId: 'codex', format: 'toml-region', content: '[mcp_servers.acc]\ncommand = "new"' };
    const before = 'keep = true\r\n# >>> agent-control-center\r\n[mcp_servers.acc]\r\ncommand = "old"\r\n# <<< agent-control-center\r\nkeep2 = false';
    expect(materialize(before, file)).toBe(before.replace('"old"', '"new"'));
    expect(() => materialize('# >>> agent-control-center\n', file)).toThrow(/mismatched markers/);
    expect(() => materialize('', { ...file, content: '[mcp_servers.acc]\ncommand = ""' })).toThrow(/invalid MCP entry/);
  });
});
