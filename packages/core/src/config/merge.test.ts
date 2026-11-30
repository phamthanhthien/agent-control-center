import { describe, expect, it } from 'vitest';
import { materialize, mergeJsonRecords, type OutputFile } from '../index.js';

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
});
