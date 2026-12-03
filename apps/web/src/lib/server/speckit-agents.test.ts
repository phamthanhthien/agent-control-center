import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, ensureWorkspace, openDatabase } from '@acc/db';
import { readSpeckitData } from './integrations';

const saved = process.env.ACC_HOME;
let repo = '';

beforeEach(() => {
  process.env.ACC_HOME = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-agents-')));
  repo = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-agents-repo-'))), 'app');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  for (const feature of ['001-login', '002-cart']) {
    mkdirSync(path.join(repo, 'specs', feature), { recursive: true });
    writeFileSync(path.join(repo, 'specs', feature, 'spec.md'), `# ${feature}\n`);
  }
  const db = openDatabase(path.join(process.env.ACC_HOME, 'acc.db'));
  ensureWorkspace(db, repo);
  const session = (id: string, tool: string, feature: string | null) =>
    db.$sqlite
      .prepare(
        `INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status, spec_feature)
         VALUES (?, ?, 'app', 'm', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'ended', ?)`
      )
      .run(id, tool, feature);
  const file = (id: string, p: string) =>
    db.$sqlite.prepare("INSERT INTO agent_session_files (session_id, path, edits, first_at, last_at) VALUES (?, ?, 1, 'a', 'b')").run(id, p);
  session('s1', 'kiro', null);
  file('s1', 'specs/001-login/spec.md');
  session('s2', 'cursor', '001-login');
  closeDatabase(db);
});
afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
});

describe('Specs in progress, Agent column', () => {
  it('lists the tools that edited specs/<feature>/ or were linked to it, and nothing for a spec with no session', async () => {
    const specs = (await readSpeckitData()).specs;
    expect(specs.find((spec) => spec.name === '001-login')?.agents).toEqual(['cursor', 'kiro']);
    expect(specs.find((spec) => spec.name === '002-cart')?.agents).toEqual([]);
  });
});
