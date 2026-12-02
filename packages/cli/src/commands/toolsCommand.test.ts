import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, readWorkspaceTools, setWorkspaceTools } from '@acc/db';
import { accHome, initAcc, syncRepo, type SyncOptions } from './engine.js';
import { toolsCommand } from './toolsCommand.js';

const previous = process.env.ACC_HOME;
let repo: string;

beforeEach(async () => {
  process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
  repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(process.cwd());
  await syncRepo(repo, { accRoot: process.cwd() });
});

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

function store(choices: Record<string, boolean>): void {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  setWorkspaceTools(db, path.basename(repo), choices);
  closeDatabase(db);
}

describe('acc tools', () => {
  it('lists the registry with the default state', async () => {
    const text = await toolsCommand(['list'], { yes: false });
    expect(text).toContain('codegraph  CodeGraph  pinned 1.1.0');
    expect(text).toMatch(/figma .*default off/);
    expect(text).toMatch(/archify .*default on/);
  });

  it('enable and disable sync the workspace with the resulting tool list', async () => {
    store({ codegraph: true, archify: true });
    const seen: SyncOptions[] = [];
    const sync = async (_repo: string, options: SyncOptions) => {
      seen.push(options);
      return { workspaceId: path.basename(repo), dryRun: false, files: [] };
    };
    const out = await toolsCommand(['enable', 'figma', '--workspace', path.basename(repo)], { yes: false, sync });
    expect(out).toContain('enabled figma');
    expect(seen[0]?.tools?.sort()).toEqual(['archify', 'codegraph', 'figma']);
    const off = await toolsCommand(['disable', 'codegraph', '--workspace', path.basename(repo)], { yes: false, sync });
    expect(seen[1]?.tools?.sort()).toEqual(['archify']);
    expect(seen[1]?.purgeToolData).toEqual([]);
    expect(off).toContain('data kept');
    // Data is only deleted when asked for and confirmed.
    await toolsCommand(['disable', 'codegraph', '--delete-data', '--yes', '--workspace', path.basename(repo)], { yes: true, sync });
    expect(seen[2]?.purgeToolData).toEqual(['codegraph']);
    expect(await toolsCommand(['enable', 'nope'], { yes: false, sync })).toContain('Unknown tool: nope');
  });

  it('keeps the stored choice in the database', () => {
    store({ figma: true });
    const db = openDatabase(path.join(accHome(), 'acc.db'));
    expect(readWorkspaceTools(db, path.basename(repo))).toEqual({ figma: true });
    closeDatabase(db);
  });
});
