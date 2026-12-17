import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import type { McpServices } from '@acc/server';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { findRepos } from './repoCatalog.js';
import { freshenLocked, resumeContextTool, saveHandoffTool } from './tools.js';
import { callServer, findReposVia, mcpModeOf, resumeContextVia, saveHandoffVia } from './via-server.js';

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
};

function boot(mcp?: McpServices) {
  return runServer(createContainer({ home, schemaVersion: 'test-schema', appVersion: 'test-app' }), { home, appVersion: 'test-app', mcp });
}

describe('MCP hot calls through the local server', () => {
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
