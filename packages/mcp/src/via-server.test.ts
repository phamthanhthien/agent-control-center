import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import type { McpServices } from '@acc/server';
import { writeGatewayPolicy } from '@acc/core';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { findRepos } from './repoCatalog.js';
import { isDbOp, mcpDb, runDbOp } from './db-ops.js';
import { childToolEnv, listChildSessionsTool } from './children.js';
import { createGateway, createGatewayService, gatewayServerDefs } from './gateway/tools.js';
import { gatewayToolsVia } from './gateway.js';
import { freshenLocked, resumeContextTool, saveHandoffTool } from './tools.js';
import { memoryForgetTool, memorySaveTool, memorySearchTool } from './memory.js';
import { callRow, recordCallRow } from './telemetry.js';
import {
  callServer,
  findReposVia,
  mcpModeOf,
  memoryForgetVia,
  memorySaveVia,
  memorySearchVia,
  recordCallVia,
  resumeContextVia,
  saveHandoffVia,
} from './via-server.js';

let home: string;
const previousHome = process.env.ACC_HOME;
const NO_DB = { found: false, reason: 'ACC database not found. Run acc init.' };

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-mcp-via-'));
  process.env.ACC_HOME = home;
});
afterEach(() => {
  if (previousHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previousHome;
  fs.rmSync(home, { recursive: true, force: true });
});

const served: McpServices = {
  resumeContext: async (input) => ({ found: true, via: 'server', cwd: input.cwd, branch: input.branch, scope: input.scope, client: input.client }),
  saveHandoff: async (input) => ({ saved: true, via: 'server', args: input.args }),
  findRepos: async (query) => ({ repos: [{ id: `served-${query ?? 'all'}` }] }),
  memorySearch: async (input) => ({ memories: [], via: 'server', args: input.args }),
  memorySave: async () => ({ saved: true, id: 'mem-served', via: 'server' }),
  memoryForget: async (input) => ({ forgotten: input.created.includes(input.args.id ?? ''), via: 'server' }),
  recordTelemetry: async () => undefined,
  dbOp: async (op, args) => (isDbOp(op) ? { result: runDbOp(op, args, home) ?? null } : null),
};

function boot(mcp?: McpServices) {
  return runServer(createContainer({ home, schemaVersion: 'test-schema', appVersion: 'test-app' }), { home, appVersion: 'test-app', mcp });
}

describe('MCP hot calls through the local server', () => {
  it('shares a fixture between connections and falls back after shutdown', async () => {
    const previous = process.env.ACC_MCP_MODE;
    process.env.ACC_MCP_MODE = 'server';
    const log = path.join(home, 'starts');
    const directory = path.join(home, 'library/mcp');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
      path.join(directory, 'servers.yaml'),
      JSON.stringify({
        servers: {
          shared: {
            command: process.execPath,
            args: [path.join(import.meta.dirname, 'fixtures/gateway-server.mjs')],
            gateway: true,
            env: { FIXTURE_START_LOG: log },
          },
        },
      })
    );
    writeGatewayPolicy(home, { servers: { shared: { trustAnnotations: true } } });
    const gateway = createGatewayService(home);
    const stopped = boot({ ...served, gateway });
    const first = createGateway();
    const second = createGateway();
    try {
      await waitForServer(home);
      const defs = await gatewayServerDefs(home, 'repo');
      expect((await first.findMcp(defs, { query: 'echo' })).hits).toHaveLength(1);
      await first.close();
      expect(await second.callTool(defs, 'shared', 'echo_text', { text: 'hi' }, 'repo')).toMatchObject({ content: [{ text: 'echo:hi' }] });
      expect(second.pool.stats().live).toEqual([]);
      expect(fs.readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(1);
      expect(await gateway.run('repo', 'shared', 'wrong')).toBeNull();
      await stopServer(home);
      await stopped;
      expect(await second.callTool(defs, 'shared', 'echo_text', { text: 'local' }, 'repo')).toMatchObject({ content: [{ text: 'echo:local' }] });
      expect(second.pool.stats().live).toHaveLength(1);
    } finally {
      if (previous === undefined) delete process.env.ACC_MCP_MODE;
      else process.env.ACC_MCP_MODE = previous;
      await first.close();
      await second.close();
      await stopServer(home);
      await stopped;
    }
  });

  it('defaults to direct mode and only asks the server for ACC_MCP_MODE=server', () => {
    expect(mcpModeOf({})).toBe('direct');
    expect(mcpModeOf({ ACC_MCP_MODE: 'server' })).toBe('server');
    expect(mcpModeOf({ ACC_MCP_MODE: 'other' })).toBe('direct');
  });

  it('answers directly in direct mode even when a server runs', async () => {
    const stopped = boot(served);
    await waitForServer(home);
    expect(await resumeContextVia('/repo', {}, {}, 'kiro-cli', { mode: 'direct' })).toEqual(NO_DB);
    await stopServer(home);
    await stopped;
  });

  it('finds a restarted server with its new port and token on the next call', async () => {
    const options = { mode: 'server' as const };
    const first = boot(served);
    const before = await waitForServer(home);
    expect(await findReposVia('one', options)).toEqual({ repos: [{ id: 'served-one' }] });
    await stopServer(home);
    await first;
    // Each call reads server.json again, so nothing keeps the old credential.
    const second = boot(served);
    const after = await waitForServer(home);
    expect(after.info.token).not.toBe(before.info.token);
    expect(await findReposVia('two', options)).toEqual({ repos: [{ id: 'served-two' }] });
    await stopServer(home);
    await second;
  });

  it('serves resume_context, save_handoff and find_repo from the running server', async () => {
    const stopped = boot(served);
    await waitForServer(home);
    const options = { mode: 'server' as const };
    expect(await resumeContextVia('/repo', { workspaceId: 'repo' }, { branch: 'main' }, 'kiro-cli', options)).toMatchObject({
      via: 'server',
      cwd: '/repo',
      branch: 'main',
      scope: { workspaceId: 'repo' },
      client: 'kiro-cli',
    });
    expect(await saveHandoffVia('/repo', {}, { goal: 'g' }, undefined, options)).toEqual({ saved: true, via: 'server', args: { goal: 'g' } });
    expect(await findReposVia('web', options)).toEqual({ repos: [{ id: 'served-web' }] });
    await stopServer(home);
    await stopped;
  });

  it('falls back to the direct answer when no server runs and none can be started', async () => {
    expect(await resumeContextVia('/repo', {}, {}, undefined, { mode: 'server' })).toEqual(NO_DB);
    expect(await findReposVia(undefined, { mode: 'server' })).toEqual({ repos: [] });
  });

  it('falls back when the server has no MCP services (503)', async () => {
    const stopped = boot();
    await waitForServer(home);
    expect(await resumeContextVia('/repo', {}, {}, undefined, { mode: 'server' })).toEqual(NO_DB);
    await stopServer(home);
    await stopped;
  });

  it('starts a cold server on demand and uses it', async () => {
    let stopped: Promise<unknown> | undefined;
    let starts = 0;
    const started = Date.now();
    const result = await callServer<{ repos: { id: string }[] }>(
      '/api/v1/mcp/repos?query=cold',
      { method: 'GET' },
      {
        mode: 'server',
        startTimeoutMs: 10_000,
        start: () => {
          starts += 1;
          stopped = boot(served);
        },
      }
    );
    expect(result).toEqual({ repos: [{ id: 'served-cold' }] });
    expect(starts).toBe(1);
    expect(Date.now() - started).toBeLessThan(10_000);
    await stopServer(home);
    await stopped;
  });

  it('gives up after the start timeout and answers directly', async () => {
    const started = Date.now();
    expect(await resumeContextVia('/repo', {}, {}, undefined, { mode: 'server', startTimeoutMs: 300, start: () => undefined })).toEqual(NO_DB);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('MCP memory and telemetry through the local server', () => {
  const options = { mode: 'server' as const };

  it('serves memory_search, memory_save and memory_forget and tracks saved ids on the caller', async () => {
    const stopped = boot(served);
    await waitForServer(home);
    const created = new Set<string>();
    expect(await memorySearchVia({}, { query: 'q', limit: 2 }, 'kiro-cli', options)).toEqual({ memories: [], via: 'server', args: { query: 'q', limit: 2 } });
    expect(await memorySaveVia({}, { text: 'a fact' }, created, 'kiro-cli', options)).toMatchObject({ saved: true, id: 'mem-served' });
    expect([...created]).toEqual(['mem-served']);
    expect(await memoryForgetVia({}, { id: 'mem-served' }, created, options)).toEqual({ forgotten: true, via: 'server' });
    expect(await memoryForgetVia({}, { id: 'other' }, created, options)).toEqual({ forgotten: false, via: 'server' });
    await stopServer(home);
    await stopped;
  });

  it('answers memory calls directly when no server answers', async () => {
    const created = new Set<string>();
    const reason = 'ACC database not found. Run acc init.';
    expect(await memorySearchVia({}, { query: 'q' }, undefined, options)).toEqual({ memories: [], reason });
    expect(await memorySaveVia({}, { text: 't' }, created, undefined, options)).toEqual({ saved: false, reason });
    expect(await memoryForgetVia({}, { id: 'x' }, created, options)).toEqual({ forgotten: false, reason });
  });

  it('sends a telemetry row to the server only while the telemetry switch is on', async () => {
    const rows: unknown[] = [];
    const stopped = boot({ ...served, recordTelemetry: async (row) => void rows.push(row) });
    await waitForServer(home);
    const call = { tool: 'get_rules', args: { path: 'a.ts' }, result: { rules: [{ id: 'r1' }] }, clientName: 'kiro-cli', cwd: '/repo', durationMs: 3, ts: 7 };
    await recordCallVia(call, options);
    expect(rows).toEqual([]);
    fs.writeFileSync(path.join(home, 'telemetry.on'), '');
    await recordCallVia(call, options);
    expect(rows).toEqual([callRow(call)]);
    expect(rows).toEqual([{ ...callRow(call), argKeys: ['path'], artifactIds: ['r1'], clientVersion: undefined }]);
    await stopServer(home);
    await stopped;
  });

  it('writes the telemetry row itself when no server answers, and the server path writes the same row', async () => {
    fs.writeFileSync(path.join(home, 'telemetry.on'), '');
    closeDatabase(openDatabase(path.join(home, 'acc.db')));
    const count = (): number => {
      const db = openDatabase(path.join(home, 'acc.db'));
      try {
        return (db.$sqlite.prepare('SELECT COUNT(*) AS n FROM mcp_calls').get() as { n: number }).n;
      } finally {
        closeDatabase(db);
      }
    };
    const call = { tool: 'get_rules', args: {}, result: null, cwd: '/nowhere', durationMs: 1, ts: Date.now() };
    await recordCallVia(call, options);
    expect(count()).toBe(1);
    const stopped = boot({ ...served, recordTelemetry: async (row) => recordCallRow(row) });
    await waitForServer(home);
    await recordCallVia(call, options);
    expect(count()).toBe(2);
    await stopServer(home);
    await stopped;
  });
});

describe('MCP hot calls: served and direct answers match on a real database', () => {
  it('save_handoff through the server, then resume_context and find_repo served equal direct', async () => {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-mcp-via-repo-')));
    try {
      execFileSync('git', ['init', '-q', '-b', 'feature/served'], { cwd: repo });
      const seed = openDatabase(path.join(home, 'acc.db'));
      seed.$sqlite
        .prepare(
          "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
        )
        .run(repo);
      closeDatabase(seed);
      const real: McpServices = {
        resumeContext: ({ cwd, scope, branch, spec, client }) => resumeContextTool(cwd, scope, { branch, spec }, client, { freshen: freshenLocked }),
        saveHandoff: ({ cwd, scope, args, client }) => saveHandoffTool(cwd, scope, args, client, { freshen: freshenLocked }),
        findRepos: async (query) => findRepos(query),
        memorySearch: ({ scope, args, client }) => memorySearchTool(scope, args, client, { freshen: freshenLocked }),
        memorySave: ({ scope, args, client }) => memorySaveTool(scope, args, new Set<string>(), client, { freshen: freshenLocked }),
        memoryForget: async ({ scope, args, created }) => memoryForgetTool(scope, args, new Set(created)),
        recordTelemetry: async (row) => recordCallRow(row),
      };
      const stopped = boot(real);
      await waitForServer(home);
      const options = { mode: 'server' as const };
      expect(await saveHandoffVia(repo, {}, { goal: 'Serve the hot path', next: 'Measure it' }, 'kiro-cli', options)).toMatchObject({
        saved: true,
        workspace: 'app',
        branch: 'feature/served',
      });
      const viaServer = await resumeContextVia(repo, {}, {}, 'kiro-cli', options);
      const direct = await resumeContextTool(repo, {}, {}, 'kiro-cli');
      expect(viaServer).toMatchObject({ found: true });
      expect(JSON.stringify(viaServer)).toContain('Serve the hot path');
      expect(viaServer).toEqual(direct);
      expect(await findReposVia('ap', options)).toEqual(findRepos('ap'));
      await stopServer(home);
      await stopped;
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('run_command, child session and gateway database work through the local server', () => {
  const seedSession = (id: string) => {
    const db = openDatabase(path.join(home, 'acc.db'));
    db.$sqlite
      .prepare(
        `INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status, source, origin_path, ended_at, depth)
         VALUES (?, 'kiro', 'app', 'm', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'running', 'acp', '/work', NULL, 0)`
      )
      .run(id);
    closeDatabase(db);
  };

  it('runs the operation inside the server in server mode and in this process otherwise', async () => {
    seedSession('s1');
    const seen: string[] = [];
    const stopped = boot({ ...served, dbOp: async (op, args) => (seen.push(op), served.dbOp(op, args)) });
    await waitForServer(home);
    const direct = await mcpDb(home, 'sessionById', { id: 's1' }, { mode: 'direct' });
    const via = await mcpDb(home, 'sessionById', { id: 's1' }, { mode: 'server' });
    expect(direct).toEqual({ id: 's1', cwd: '/work', depth: 0, workspaceId: 'app', teamRole: null, teamPosition: null });
    expect(via).toEqual(direct);
    expect(seen).toEqual(['sessionById']);
    // A null answer is a real answer, not a reason to ask twice.
    expect(await mcpDb(home, 'getPermission', { id: 'nope' }, { mode: 'server' })).toBeNull();
    expect(seen).toEqual(['sessionById', 'getPermission']);
    await stopServer(home);
    await stopped;
  });

  it('gives the same child tool answer through the server as in this process, and falls back without a server', async () => {
    seedSession('s1');
    const env = { ...childToolEnv(), accHome: home, sessionId: 's1' };
    const direct = await listChildSessionsTool(env);
    const stopped = boot(served);
    await waitForServer(home);
    process.env.ACC_MCP_MODE = 'server';
    try {
      expect(await listChildSessionsTool(env)).toEqual(direct);
      await stopServer(home);
      await stopped;
      expect(await listChildSessionsTool(env)).toEqual(direct);
    } finally {
      delete process.env.ACC_MCP_MODE;
    }
  });

  it('reads the gateway tool switches through the server', async () => {
    const stopped = boot(served);
    await waitForServer(home);
    const switches = await mcpDb(home, 'workspaceTools', { workspaceId: 'app' }, { mode: 'server' });
    expect(switches).toEqual({});
    expect(await gatewayToolsVia(home, undefined)).toEqual([]);
    await stopServer(home);
    await stopped;
  });
});
