import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '../client.js';
import {
  readGatewayServer,
  readGatewayServers,
  readGatewayServerTokens,
  readGatewayTool,
  recordGatewayError,
  removeGatewayServer,
  replaceGatewayCatalog,
  searchGatewayCatalog,
} from './store.js';

const server = { serverId: 'figma', source: 'tool', configHash: 'h1', serverVersion: '1.2.3' };
const tools = [
  {
    tool: 'get_design_context',
    description: 'Read the design of a frame',
    inputSchema: { type: 'object', properties: { node: { type: 'string' } } },
    annotations: { readOnlyHint: true },
    tokens: 40,
  },
  { tool: 'createPullRequest', title: 'Tạo bản thiết kế', description: 'Create something', inputSchema: { type: 'object' }, tokens: 25 },
  { tool: 'delete_frame', description: 'Remove a frame', inputSchema: { type: 'object' }, tokens: 10 },
];

describe('gateway catalog tables', () => {
  it('are created when the database opens, and opening again changes nothing', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'acc-gwdb-')), 'acc.db');
    const first = openDatabase(file);
    replaceGatewayCatalog(first, server, tools);
    const names = (first.$sqlite.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'gateway_%' ORDER BY name").all() as { name: string }[]).map(
      (row) => row.name
    );
    expect(names).toEqual(expect.arrayContaining(['gateway_servers', 'gateway_tools', 'gateway_tools_fts']));
    closeDatabase(first);
    const second = openDatabase(file);
    expect(readGatewayServers(second)).toHaveLength(1);
    expect(readGatewayTool(second, 'figma', 'delete_frame')?.tokens).toBe(10);
    closeDatabase(second);
  });

  it('stores one row per tool, the server totals and the parsed schema and annotations', () => {
    const db = openDatabase(':memory:');
    replaceGatewayCatalog(db, server, tools, new Date('2026-12-18T01:00:00Z'));
    expect(readGatewayServer(db, 'figma')).toEqual({
      serverId: 'figma',
      source: 'tool',
      configHash: 'h1',
      serverVersion: '1.2.3',
      listedAt: '2026-12-18T01:00:00.000Z',
      lastError: null,
      toolCount: 3,
      descriptorTokens: 75,
    });
    const tool = readGatewayTool(db, 'figma', 'get_design_context');
    expect(tool?.inputSchema).toEqual({ type: 'object', properties: { node: { type: 'string' } } });
    expect(tool?.annotations).toEqual({ readOnlyHint: true });
    expect(readGatewayTool(db, 'figma', 'createPullRequest')?.annotations).toBeNull();
    expect(readGatewayServerTokens(db)).toEqual({ figma: 75 });
    closeDatabase(db);
  });

  it('replaces the rows of a server on the next listing and leaves other servers alone', () => {
    const db = openDatabase(':memory:');
    replaceGatewayCatalog(db, server, tools);
    replaceGatewayCatalog(db, { ...server, serverId: 'other' }, [{ tool: 'ping', description: 'Ping', inputSchema: {}, tokens: 5 }]);
    replaceGatewayCatalog(db, { ...server, configHash: 'h2' }, [tools[2] as (typeof tools)[number]]);
    expect(searchGatewayCatalog(db, '', { serverIds: ['figma'] }).map((row) => row.tool)).toEqual(['delete_frame']);
    expect(searchGatewayCatalog(db, 'design', { serverIds: ['figma'] })).toEqual([]);
    expect(searchGatewayCatalog(db, 'ping', { serverIds: ['figma', 'other'] }).map((row) => row.tool)).toEqual(['ping']);
    expect(readGatewayServer(db, 'figma')).toMatchObject({ configHash: 'h2', toolCount: 1, descriptorTokens: 10 });
    closeDatabase(db);
  });

  it('matches words as prefixes, ignoring accents, case, underscores and camelCase', () => {
    const db = openDatabase(':memory:');
    replaceGatewayCatalog(db, server, tools);
    const find = (query: string): string[] => searchGatewayCatalog(db, query, { serverIds: ['figma'] }).map((row) => row.tool);
    expect(find('design context')).toEqual(['get_design_context']);
    expect(find('DESIGN')).toContain('get_design_context');
    expect(find('pull request')).toEqual(['createPullRequest']);
    expect(find('thiet ke')).toEqual(['createPullRequest']);
    expect(find('thiết kế')).toEqual(['createPullRequest']);
    expect(find('figma')).toHaveLength(3);
    expect(find('nothing like this')).toEqual([]);
    expect(find('!!!')).toEqual([]);
    expect(searchGatewayCatalog(db, 'design', { serverIds: [] })).toEqual([]);
    closeDatabase(db);
  });

  it('caps the answer and returns a snippet of the description', () => {
    const db = openDatabase(':memory:');
    replaceGatewayCatalog(db, server, tools);
    expect(searchGatewayCatalog(db, '', { serverIds: ['figma'], limit: 2 })).toHaveLength(2);
    const [hit] = searchGatewayCatalog(db, 'frame', { serverIds: ['figma'], limit: 1 });
    expect(hit?.snippet).toContain('frame');
    closeDatabase(db);
  });

  it('keeps the last good rows when a listing fails and records a capped error', () => {
    const db = openDatabase(':memory:');
    replaceGatewayCatalog(db, server, tools);
    recordGatewayError(db, server, 'x'.repeat(500));
    const row = readGatewayServer(db, 'figma');
    expect(row?.lastError).toHaveLength(300);
    expect(row?.toolCount).toBe(3);
    expect(row?.listedAt).not.toBeNull();
    expect(searchGatewayCatalog(db, '', { serverIds: ['figma'] })).toHaveLength(3);
    replaceGatewayCatalog(db, server, tools);
    expect(readGatewayServer(db, 'figma')?.lastError).toBeNull();
    closeDatabase(db);
  });

  it('records an error for a server that was never listed, and excludes it from the token map', () => {
    const db = openDatabase(':memory:');
    recordGatewayError(db, { serverId: 'new', source: 'library', configHash: 'h' }, 'spawn failed');
    expect(readGatewayServer(db, 'new')).toMatchObject({ listedAt: null, lastError: 'spawn failed', toolCount: 0 });
    expect(readGatewayServerTokens(db)).toEqual({});
    closeDatabase(db);
  });

  it('removes a server with its rows', () => {
    const db = openDatabase(':memory:');
    replaceGatewayCatalog(db, server, tools);
    removeGatewayServer(db, 'figma');
    expect(readGatewayServer(db, 'figma')).toBeNull();
    expect(searchGatewayCatalog(db, 'frame', { serverIds: ['figma'] })).toEqual([]);
    closeDatabase(db);
  });

  it('keeps one row for a tool name the server lists twice', () => {
    const db = openDatabase(':memory:');
    replaceGatewayCatalog(db, server, [tools[0] as (typeof tools)[number], tools[0] as (typeof tools)[number]]);
    expect(readGatewayServer(db, 'figma')).toMatchObject({ toolCount: 1, descriptorTokens: 40 });
    closeDatabase(db);
  });
});
