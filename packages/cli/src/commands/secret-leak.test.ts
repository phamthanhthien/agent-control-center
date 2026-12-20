import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadMcpServers, secretStore } from '@acc/core';
import { closeDatabase, openDatabase } from '@acc/db';
import { createGateway, libraryServerDef } from '@acc/mcp';
import { initAcc, syncRepo } from './engine.js';
import { gatewayCommand } from './gateway.js';
import { installPrepared, prepareInstall } from '../install/service.js';

/*
 * The leak test of docs/design/tool-gateway.md §13.4. A unique secret value goes through install, sync, `find_mcp` and
 * `call_tool` with a server that echoes it back. Afterwards it may exist in the secret backend and nowhere else: not in a
 * file of the repo, not in a file of ACC_HOME outside the backend folder, not in any column of acc.db, not in a tool result.
 * CI runs this on macOS, Linux and Windows with the file backend (ACC_SECRET_BACKEND=file, set by vitest.setup.ts).
 */

const FIXTURE = path.resolve(import.meta.dirname, '../../../mcp/src/fixtures/gateway-server.mjs');
let root = '';
let before: string | undefined;

beforeEach(() => {
  before = process.env.ACC_HOME;
  root = mkdtempSync(path.join(tmpdir(), 'acc-leak-'));
  process.env.ACC_HOME = path.join(root, 'acc-home');
  mkdirSync(process.env.ACC_HOME, { recursive: true });
});
afterEach(() => {
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
  rmSync(root, { recursive: true, force: true });
});

function filesUnder(dir: string, skip: (full: string) => boolean): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (skip(full)) continue;
    if (entry.isDirectory()) found.push(...filesUnder(full, skip));
    else if (statSync(full).isFile()) found.push(full);
  }
  return found;
}

/** Every column of every table, as text. */
function databaseText(file: string): string {
  const db = openDatabase(file);
  try {
    const tables = db.$sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    return tables.map(({ name }) => JSON.stringify(db.$sqlite.prepare(`SELECT * FROM "${name}"`).all())).join('\n');
  } finally {
    closeDatabase(db);
  }
}

describe('secret leak test', () => {
  it('keeps a secret value in the backend only, from install to a tool result', async () => {
    const home = process.env.ACC_HOME ?? '';
    const repo = path.join(root, 'repo');
    mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init'], { cwd: repo });
    initAcc(process.cwd(), { targets: ['cursor', 'kiro'] });
    const value = `LEAK-${randomBytes(12).toString('hex')}`;

    // Install a server that gets the value in its environment and echoes it on request.
    const json = JSON.stringify({
      mcpServers: { 'leak-echo': { command: process.execPath, args: [FIXTURE], env: { FIXTURE_EXTRAS: '1', LEAK_TOKEN: value }, gateway: true } },
    });
    const prepared = await prepareInstall({ text: json }, { home, accRoot: process.cwd() });
    const installed = await installPrepared(prepared, { scope: 'global', loadMode: 'always' }, { home, accRoot: process.cwd() });
    expect(installed.messages.join('\n')).toContain('Moved LEAK_TOKEN of leak-echo');
    const store = secretStore({ home });
    expect(await store.get('leak-echo-leak-token')).toBe(value);
    const server = loadMcpServers(process.cwd()).find((item) => item.id === 'leak-echo');
    expect(server?.env?.LEAK_TOKEN).toBe('${secret:leak-echo-leak-token}');

    // Sync: a server behind the gateway is not written to any agent file.
    const synced = await syncRepo(repo, { accRoot: process.cwd() });
    expect(synced.files.length).toBeGreaterThan(0);

    // Gateway: find the tool, allow it, call it. The server returns its own environment.
    gatewayCommand(['policy', 'set', 'leak-echo/*', 'allow']);
    const gateway = createGateway({ file: path.join(home, 'acc.db') });
    const results: unknown[] = [];
    try {
      const defs = [libraryServerDef(server ?? { id: 'missing' })];
      results.push(await gateway.findMcp(defs, { query: 'environment variable' }, path.basename(repo)));
      results.push(await gateway.callTool(defs, 'leak-echo', 'show_env', { name: 'LEAK_TOKEN' }, path.basename(repo)));
      results.push(await gateway.callTool(defs, 'leak-echo', 'show_env', { name: 'FIXTURE_EXTRAS' }, path.basename(repo)));
    } finally {
      await gateway.close();
    }
    const echoed = JSON.stringify(results[1]);
    expect(echoed).toContain('LEAK_TOKEN=[secret:leak-echo-leak-token]');
    expect(JSON.stringify(results[2])).toContain('FIXTURE_EXTRAS=1');
    expect(JSON.stringify(results)).not.toContain(value);

    // Scan: the repo (with .git), ACC_HOME without the backend folder, and every column of acc.db.
    const secretsDir = path.join(home, 'secrets');
    const files = [...filesUnder(repo, () => false), ...filesUnder(home, (full) => full === secretsDir)];
    expect(files.length).toBeGreaterThan(5);
    const leaks = files.filter((file) => readFileSync(file).includes(value));
    expect(leaks).toEqual([]);
    expect(databaseText(path.join(home, 'acc.db'))).not.toContain(value);
    expect(readFileSync(path.join(secretsDir, 'leak-echo-leak-token'), 'utf8')).toBe(value);
    // The scan itself works: it finds the value in the backend folder.
    expect(filesUnder(secretsDir, () => false).filter((file) => readFileSync(file).includes(value))).toHaveLength(1);
  }, 60_000);
});
