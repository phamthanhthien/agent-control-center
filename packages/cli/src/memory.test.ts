import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { memoryCommand } from './memory.js';

const savedHome = process.env.ACC_HOME;
let root: string;
let repo: string;

function register(id: string, folder: string): void {
  const db = openDatabase(path.join(root, 'acc-home', 'acc.db'));
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(id, folder);
  closeDatabase(db);
}

const run = (args: string[], cwd = repo) => memoryCommand(args, cwd);
const idOf = (text: string): string => /^(\w{12})\s/m.exec(text)![1]!;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-memory-cli-')));
  repo = path.join(root, 'eshop');
  mkdirSync(repo, { recursive: true });
  process.env.ACC_HOME = path.join(root, 'acc-home');
  register('eshop', repo);
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = savedHome;
  rmSync(root, { recursive: true, force: true });
});

describe('acc memory', () => {
  it('adds, lists, searches, edits with versions, pins and forgets', async () => {
    expect(await run(['list'])).toBe('no memories');
    expect(await run(['add', 'Use TanStack Query for client state', '--type', 'decision'])).toMatch(/^added \w{12}:/);
    // In a registered repo the default scope is repo, so the memory belongs to eshop.
    expect(await run(['list'])).toMatch(/decision\s+eshop\s+1\.00\s+Use TanStack Query/);
    expect(await run(['add', 'Use TanStack Query for client state', '--type', 'decision'])).toMatch(/^already known/);
    const id = idOf(await run(['list']));
    expect(await run(['search', 'tanstack'])).toContain('TanStack Query');
    expect(await run(['search', 'redux'])).toBe('no matches');
    expect(await run(['edit', id, '--text', 'Use TanStack Query for server state'])).toContain('version 2');
    expect(await run(['versions', id])).toMatch(/v2[\s\S]*v1[\s\S]*client state/);
    expect(await run(['restore-version', id, '1'])).toContain('version 3');
    expect(await run(['pin', id])).toContain('pinned');
    expect(await run(['show', id])).toMatch(/versions: v3 user, v2 user, v1 user/);
    expect(await run(['forget', id])).toContain('purged in 30 days');
    expect(await run(['list'])).toBe('no memories');
    expect(await run(['list', '--status', 'forgotten'])).toContain('Use TanStack Query');
    expect(await run(['restore', id])).toContain('active');
    expect(await run(['forget', id, '--now'])).toContain('deleted');
    expect(await run(['list', '--status', 'all'])).toBe('no memories');
  });

  it('adds a global memory outside any repo and refuses scope repo without one', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(elsewhere);
    expect(await run(['add', 'Always reply in Vietnamese', '--type', 'convention'], elsewhere)).toMatch(/^added/);
    expect(await run(['list', '--scope', 'global'], elsewhere)).toContain('global');
    await expect(run(['add', 'Needs a repo to live in', '--scope', 'repo'], elsewhere)).rejects.toThrow(/needs a repo/);
    await expect(run(['add', 'x'.repeat(301)])).rejects.toThrow(/300/);
    await expect(run(['add', 'Bad type here please', '--type', 'nope'])).rejects.toThrow(/Unknown type/);
  });

  it('approves a pending memory and merges two', async () => {
    await run(['add', 'Global decisions wait for a person', '--type', 'decision', '--pending']);
    const id = idOf(await run(['list']));
    expect(await run(['approve', id])).toContain('active');
    await run(['add', 'Second memory to fold in later', '--type', 'decision']);
    const ids = (await run(['list'])).split('\n').map((entry) => entry.slice(0, 12));
    const other = ids.find((entry) => entry !== id)!;
    expect(await run(['merge', id, other])).toContain('merged');
    expect(await run(['list'])).not.toContain('Second memory');
  });

  it('previews an import, writes it only with --yes, and does not duplicate on a second run', async () => {
    const file = path.join(root, 'notes.md');
    writeFileSync(file, '## Fixes\n- Hydration errors vanish after wrapping the provider\n\n## Conventions\n- Use pnpm, never npm, in this repo\n');
    const preview = await run(['import', file]);
    expect(preview).toContain('2 to add');
    expect(preview).toContain('Nothing written');
    expect(await run(['list'])).toBe('no memories');
    expect(await run(['import', file, '--yes'])).toContain('imported: 2 added, 0 merged');
    expect(await run(['import', file, '--yes'])).toContain('imported: 0 added, 2 merged');
    expect((await run(['list'])).split('\n')).toHaveLength(2);
    await expect(run(['import', path.join(root, 'missing.md')])).rejects.toThrow(/not found/);
  });

  it('imports the rule files of a repo', async () => {
    writeFileSync(path.join(repo, 'AGENTS.md'), '- Keep components small and typed\n- Run lint before every commit\n');
    expect(await run(['import', '--from-repo'])).toContain('2 to add');
    expect(await run(['import', '--from-repo', 'eshop', '--yes'])).toContain('2 added');
    expect(await run(['list'])).toContain('convention');
  });

  it('exports JSON and Markdown to a file or stdout, and a JSON export imports into a fresh home', async () => {
    await run(['add', 'Hydration errors vanish after wrapping the provider', '--type', 'fix']);
    const md = await run(['export', '--format', 'md']);
    expect(md).toContain('### Fixes');
    const out = path.join(root, 'backup.json');
    expect(await run(['export', '--output', out])).toContain('exported');
    expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({ format: 'acc-memory', count: 1 });
    process.env.ACC_HOME = path.join(root, 'fresh-home');
    expect(await run(['import', out, '--yes'])).toContain('imported: 1 added');
    expect(await run(['list'])).toContain('Hydration errors vanish');
  });

  it('switches memory, inject and the LLM provider per repo and for all', async () => {
    expect(await run(['off'])).toContain('for eshop');
    expect(await run(['inject', 'on'])).toContain('inject on for eshop');
    expect(await run(['llm', 'cursor', '--all'])).toContain('cursor');
    const status = await run(['status']);
    expect(status).toContain('eshop: memory off, inject off, llm cursor');
    await run(['on']);
    expect(await run(['status'])).toContain('eshop: memory on, inject on');
  });

  it('scans the graph, shows a profile and keeps a hand-written one', async () => {
    writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ name: 'eshop', scripts: { build: 'next build', test: 'vitest' }, dependencies: { next: '^16.0.0', react: '^19.0.0' } })
    );
    expect(await run(['graph', 'scan'])).toMatch(/scanned 1 repos: \d+ entities/);
    expect(await run(['graph', 'show'])).toContain('eshop/repo: 1');
    expect(await run(['profile', 'show'])).toContain('stack:');
    expect(await run(['profile', 'set', 'Hand written summary of the shop'])).toContain('kept across scans');
    await run(['graph', 'scan']);
    expect(await run(['profile', 'show'])).toBe('Hand written summary of the shop');
  });

  it('purges and reports status; extract points to M2', async () => {
    expect(await run(['purge'])).toContain('purged 0 forgotten');
    expect(await run(['status'])).toContain('0 active');
    expect(await run(['extract'])).toContain('M2');
  });
});
