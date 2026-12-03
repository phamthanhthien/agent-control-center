import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addMemory, closeDatabase, openDatabase } from '@acc/db';
import { applySwitchChanges } from '../commands/switches.js';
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
    expect(status).toContain('eshop: memory off, inject off, confirmed-only on, llm cursor');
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

  it('shows the session-start block with its sizes and keeps the hook file in step with every change', async () => {
    await run(['inject', 'on']);
    expect(await run(['inject', 'show', '--repo', 'eshop'])).toContain('(nothing to print)');
    await run(['add', 'Use TanStack Query for client state', '--type', 'decision']);
    await run(['add', 'Prefer small pull requests', '--type', 'convention', '--pending']);
    const file = path.join(root, 'acc-home', 'memory-inject', 'eshop', '_.txt');
    // Confirmed memories only by default: the pending one is not in the block, and nothing backfills it.
    expect(readFileSync(file, 'utf8')).toContain('[ACC memory · eshop · 1 mục]');
    expect(readFileSync(file, 'utf8')).not.toContain('Prefer small pull requests');
    expect(await run(['confirmed-only', 'off'])).toContain('confirmed-only off for eshop');
    expect(readFileSync(file, 'utf8')).toContain('[ACC memory · eshop · 2 mục]');
    const shown = await run(['inject', 'show', '--repo', 'eshop']);
    expect(shown).toMatch(/# eshop {2}\(total \d+\/4096 B; handoff 0\/2048 B, profile 0\/512 B, memory \d+\/1536 B, 2 items\)/);
    expect(shown).toContain('- (decision) Use TanStack Query for client state [mem:');
    expect(shown).toContain('(convention, chưa xác nhận) Prefer small pull requests');
    expect(await run(['confirmed-only', 'on'])).toContain('confirmed-only on for eshop');
    expect(await run(['inject', 'show', '--repo', 'eshop'])).not.toContain('chưa xác nhận');
    expect(await run(['search', 'pull requests'])).toBe('no matches');
    expect(await run(['search', 'pull requests', '--include-pending'])).toContain('Prefer small pull requests');
    await run(['inject', 'off']);
    expect(() => readFileSync(file, 'utf8')).toThrow();
  });

  it('purges and reports status', async () => {
    expect(await run(['purge'])).toContain('purged 0 forgotten');
    expect(await run(['status'])).toContain('0 active');
    expect(await run(['extract'])).toBe('nothing to extract: no session is due');
  });
});

/** A session of the registered repo with events (and, when asked, stored prompts) for the extraction commands. */
function seedSession(options: { id: string; target?: string; prompts?: string[] }): void {
  const home = path.join(root, 'acc-home');
  const db = openDatabase(path.join(home, 'acc.db'));
  const t0 = Date.now() - 6 * 3_600_000;
  const at = (ms: number) => new Date(t0 + ms).toISOString();
  db.$sqlite
    .prepare(
      "INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, ended_at, status, turns) VALUES (?, ?, ?, 0, 'cli', 'eshop', 'm1', 'me', ?, ?, ?, 'ended', 4)"
    )
    .run(options.id, options.target ?? 'kiro', options.id, at(0), at(9000), at(9000));
  const events: [string, number, number | null, string | null, Record<string, unknown>][] = [
    ['turn.start', 0, null, null, {}],
    ['shell.exec', 1000, 0, null, { program: 'pnpm', sub: 'test' }],
    ['file.edit', 2000, null, 'src/cart.ts', {}],
    ['turn.start', 3000, null, null, {}],
    ['shell.exec', 4000, 1, null, { program: 'pnpm', sub: 'test' }],
    ['turn.start', 5000, null, null, {}],
    ['turn.start', 6000, null, null, {}],
  ];
  const ids: string[] = [];
  events.forEach(([type, ms, ok, file, meta], seq) => {
    const eventId = `${options.id}E${seq}`;
    ids.push(eventId);
    db.$sqlite
      .prepare('INSERT INTO agent_events (id, session_id, seq, ts, type, native, path, ok, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(eventId, options.id, seq, at(ms), type, 'native', file, ok, JSON.stringify(meta));
  });
  if (options.prompts?.length) {
    const rel = `2026-11/${options.id}/content.ndjson.gz`;
    const abs = path.join(home, 'content', ...rel.split('/'));
    mkdirSync(path.dirname(abs), { recursive: true });
    const lines = options.prompts.map((text, index) => JSON.stringify({ eid: ids[index === 0 ? 0 : 3], ts: t0 + index * 3000, kind: 'prompt', text }));
    const member = gzipSync(Buffer.from(`${lines.join('\n')}\n`, 'utf8'));
    writeFileSync(abs, member);
    lines.forEach((line, index) => {
      db.$sqlite
        .prepare(
          "INSERT INTO agent_content (id, session_id, event_id, ts, kind, file, member_offset, member_length, line, size, tool, use_id) VALUES (?, ?, ?, ?, 'prompt', ?, 0, ?, ?, ?, NULL, NULL)"
        )
        .run(`${options.id}:c${index}`, options.id, ids[index === 0 ? 0 : 3], at(index * 3000), rel, member.length, index, line.length);
    });
  }
  closeDatabase(db);
}

describe('acc memory extract', () => {
  it('reads a due session with the rule tier, logs the run, and finds nothing the second time', async () => {
    seedSession({ id: 'S1' });
    expect(await run(['extract', '--no-llm'])).toMatch(/S1\s+eshop\s+rules \+1/);
    expect(await run(['list', '--type', 'fix'])).toMatch(/fix\s+eshop\s+0\.85\s+`pnpm test` failed; it passed after editing src\/cart\.ts/);
    expect(await run(['extract', '--no-llm'])).toBe('nothing to extract: no session is due');
    const runs = await run(['runs']);
    expect(runs).toMatch(/rule\s+ok\s+-\s+1 items/);
    expect(runs).toContain('kiro 0/20 today');
    expect(JSON.parse(await run(['runs', '--json']))).toHaveLength(1);
    expect(await run(['maintain'])).toMatch(/^faded 0, archived 0 faded and 0 unconfirmed, marked 0 stale/);
  });

  it('backfills old sessions newest first and honours the call cap with a CLI stand-in', async () => {
    if (process.platform === 'win32') return;
    const bin = path.join(root, 'bin');
    mkdirSync(bin, { recursive: true });
    const answer = JSON.stringify([
      { text: 'Use TanStack Query for client state in the shop.', type: 'decision', scope_hint: 'global', entities: [], evidence_turns: [1], confidence: 0.95 },
    ]);
    const script = `#!/usr/bin/env node\nconst a = process.argv.slice(2);\nif (a[0] === 'whoami' || a[0] === 'status') { console.log('Logged in as test'); process.exit(0); }\nrequire('node:fs').appendFileSync(${JSON.stringify(path.join(root, 'calls.log'))}, a[0] + ' ' + process.cwd() + '\\n');\nconsole.log(${JSON.stringify(answer)});\n`;
    for (const name of ['kiro-stand-in', 'cursor-stand-in']) writeFileSync(path.join(bin, name), script, { mode: 0o755 });
    process.env.ACC_KIRO_CLI = path.join(bin, 'kiro-stand-in');
    process.env.ACC_CURSOR_AGENT = path.join(bin, 'cursor-stand-in');
    try {
      seedSession({ id: 'S2', target: 'kiro', prompts: ['How should we manage client state?', 'We decided on TanStack Query, no Redux'] });
      seedSession({ id: 'S3', target: 'cursor', prompts: ['Which state library do we use?', 'TanStack Query it is'] });
      const out = await run(['extract', '--backfill', '--days', '30', '--llm-cap', 'cursor=0,kiro=1']);
      expect(out).toMatch(/2 sessions read, 0 skipped/);
      expect(out).toMatch(/rule tier: 1 memories created, 1 already known/);
      expect(out).toMatch(/LLM tier: 1 calls, 1 memories created/);
      const calls = readFileSync(path.join(root, 'calls.log'), 'utf8').trim().split('\n');
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatch(/^chat /);
      expect(calls[0]).not.toContain('eshop');
      expect(await run(['list', '--status', 'pending'])).toMatch(/decision\s+global\s+0\.70\s+Use TanStack Query for client state in the shop\.\s+\[pending\]/);
    } finally {
      delete process.env.ACC_KIRO_CLI;
      delete process.env.ACC_CURSOR_AGENT;
    }
  });
});

describe('acc memory review', () => {
  function standIn(answer: unknown): void {
    const bin = path.join(root, 'bin');
    mkdirSync(bin, { recursive: true });
    const script = `#!/usr/bin/env node\nconst a = process.argv.slice(2);\nif (a[0] === 'whoami' || a[0] === 'status') { console.log('Logged in as test'); process.exit(0); }\nrequire('node:fs').appendFileSync(${JSON.stringify(path.join(root, 'review.log'))}, a[0] + '\\n');\nconsole.log(${JSON.stringify(JSON.stringify(answer))});\n`;
    writeFileSync(path.join(bin, 'kiro-stand-in'), script, { mode: 0o755 });
    process.env.ACC_KIRO_CLI = path.join(bin, 'kiro-stand-in');
  }

  it('dry run shows the prompt and calls nothing; a run tags memories and changes no status', async () => {
    if (process.platform === 'win32') return;
    await run(['add', 'Use pnpm workspaces for all packages of the shop.', '--type', 'decision', '--pending']);
    await run(['add', 'Right now the build is running in the terminal.', '--type', 'fact', '--pending']);
    standIn([
      { id: 'M1', tag: 'keep', reason: 'lasting decision', confidence: 0.9 },
      { id: 'M2', tag: 'reject', reason: 'task status', confidence: 0.8 },
    ]);
    try {
      const dry = await run(['review', '--dry-run', '--tool', 'kiro']);
      expect(dry).toMatch(/2 pending memories to review in 1 call/);
      expect(dry).toContain('M1 [decision] Use pnpm workspaces');
      expect(() => readFileSync(path.join(root, 'review.log'), 'utf8')).toThrow();
      const out = await run(['review', '--tool', 'kiro']);
      expect(out).toMatch(/reviewed 2 in 1 call: 1 keep, 0 merge, 0 rewrite, 1 reject/);
      expect(out).toMatch(/reject\s+0\.80\s+Right now the build[\s\S]*task status/);
      expect(readFileSync(path.join(root, 'review.log'), 'utf8').trim().split('\n')).toHaveLength(1);
      expect(await run(['list', '--status', 'pending'])).toContain('Right now the build');
      expect(await run(['review', '--tool', 'kiro'])).toMatch(/^nothing to review/);
      await expect(run(['review', 'apply', (await run(['list', '--status', 'pending'])).slice(0, 12)])).rejects.toThrow(/Only a rewrite or a merge/);
    } finally {
      delete process.env.ACC_KIRO_CLI;
    }
  });
});

describe('acc memory promote, unassigned and doctor', () => {
  function seenIn(prefix: string, count: number): void {
    const db = openDatabase(path.join(root, 'acc-home', 'acc.db'));
    const memoryId = (db.$sqlite.prepare("SELECT id FROM memories WHERE id LIKE ? || '%'").get(prefix) as { id: string }).id;
    for (let index = 0; index < count; index += 1) {
      db.$sqlite
        .prepare(
          "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, turns) VALUES (?, 'kiro', ?, 'eshop', 'm', '2026-11-27T00:00:00Z', '2026-11-27T00:30:00Z', 'ended', 4)"
        )
        .run(`${memoryId}-${index}`, `${memoryId}-${index}`);
      db.$sqlite
        .prepare("INSERT INTO memory_recalls (memory_id, session_id, path, created_at) VALUES (?, ?, 'mcp-search', '2026-11-27T00:10:00Z')")
        .run(memoryId, `${memoryId}-${index}`);
    }
    closeDatabase(db);
  }

  it('suggests a memory seen in 3 sessions, writes a switched-off rule draft linked to it, and never twice', async () => {
    writeFileSync(path.join(root, 'acc.config.yaml'), 'version: 1\n');
    expect(await run(['promote'])).toMatch(/^nothing to promote/);
    await run(['add', 'Always run pnpm lint before a commit', '--type', 'convention']);
    const id = idOf(await run(['list']));
    seenIn(id, 3);
    expect(await run(['promote'])).toMatch(/convention[\s\S]*seen in 3 sessions · suggest: rule/);
    const out = await run(['promote', id, '--rule'], root);
    expect(out).toContain('registry/rules/base/run-pnpm-lint-before-commit.md');
    const file = path.join(root, 'registry', 'rules', 'base', 'run-pnpm-lint-before-commit.md');
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('enabled: false');
    expect(text).toContain('activation: manual');
    expect(text).toContain(`Promoted from memory ${id}`.slice(0, 20));
    // The draft is off, so the memory stays active and loadable.
    expect(await run(['list'])).toContain('Always run pnpm lint');
    expect(await run(['list', '--status', 'archived'])).toBe('no memories');
    expect(await run(['promote'])).toMatch(/^nothing to promote/);
    await expect(run(['promote', id, '--skill'], root)).rejects.toThrow(/already promoted/);
  });

  it('archives the memory when its draft is switched on and restores it when it is switched off', async () => {
    writeFileSync(
      path.join(root, 'acc.config.yaml'),
      'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ntargets: []\nworkspaces: []\n'
    );
    await run(['add', 'Always run pnpm lint before a commit', '--type', 'convention']);
    const id = idOf(await run(['list']));
    seenIn(id, 3);
    await run(['promote', id, '--rule'], root);
    const draft = 'run-pnpm-lint-before-commit';
    await applySwitchChanges([{ kind: 'rule', id: draft, workspaceId: null, state: 'on' }], { source: 'cli', sync: false, start: root });
    expect(await run(['list'])).toBe('no memories');
    expect(await run(['list', '--status', 'archived'])).toContain('Always run pnpm lint');
    await applySwitchChanges([{ kind: 'rule', id: draft, workspaceId: null, state: 'off' }], { source: 'cli', sync: false, start: root });
    expect(await run(['list'])).toContain('Always run pnpm lint');
    expect(await run(['list', '--status', 'archived'])).toBe('no memories');
  });

  it('writes a skill draft for a lesson and can dismiss a suggestion', async () => {
    writeFileSync(path.join(root, 'acc.config.yaml'), 'version: 1\n');
    await run(['add', 'Clear the .next folder when the build keeps a deleted page', '--type', 'lesson']);
    await run(['add', 'Prefer small pull requests', '--type', 'convention']);
    const list = await run(['list']);
    const lesson = /^(\w{12})\s+lesson/m.exec(list)![1]!;
    const convention = /^(\w{12})\s+convention/m.exec(list)![1]!;
    seenIn(lesson, 3);
    seenIn(convention, 3);
    await expect(run(['promote', lesson], root)).rejects.toThrow(/--rule or --skill/);
    const written = await run(['promote', lesson, '--skill'], root);
    const skillPath = /wrote (registry\/skills\/\S+)/.exec(written)![1]!;
    expect(skillPath).toMatch(/^registry\/skills\/clear-next-folder-when-build/);
    const skill = readFileSync(path.join(root, skillPath), 'utf8');
    expect(skill).toContain('invocation: manual');
    expect(skill).toContain('enabled: false');
    expect(await run(['promote', convention, '--dismiss'])).toContain('will not be suggested');
    expect(await run(['promote'])).toMatch(/^nothing to promote/);
    expect(await run(['list'])).toContain('Prefer small pull requests');
  });

  it('lists unassigned folders and registers one', async () => {
    const folder = path.join(root, 'family-expense');
    mkdirSync(path.join(folder, '.git'), { recursive: true });
    const db = openDatabase(path.join(root, 'acc-home', 'acc.db'));
    for (const id of ['U1', 'U2'])
      db.$sqlite
        .prepare(
          "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, turns, source, origin_path, imported_at) VALUES (?, 'cursor', ?, 'unassigned', 'm', '2026-11-27T00:00:00Z', '2026-11-27T00:30:00Z', 'ended', 5, 'import', ?, '2026-11-27T01:00:00Z')"
        )
        .run(id, id, folder);
    closeDatabase(db);
    expect(await run(['unassigned'])).toMatch(/^\s+2\s+.*family-expense$/);
    expect(await run(['unassigned', 'register', folder])).toContain('registered family-expense');
    expect(await run(['unassigned'])).toBe('no unassigned sessions');
    expect(await run(['doctor'])).toContain('repos: 2/2 with memory on');
  });

  it('prints a doctor summary and the same as JSON', async () => {
    await run(['add', 'Use TanStack Query for client state', '--type', 'decision']);
    const text = await run(['doctor']);
    expect(text).toMatch(/memories: 1 active/);
    expect(text).toMatch(/LLM today: kiro 0\/20, cursor 0\/20/);
    expect(text).toContain('last ok never');
    const report = JSON.parse(await run(['doctor', '--json']));
    expect(report.counts.active).toBe(1);
    expect(report.queue).toHaveProperty('unassignedSessions', 0);
  });

  it('shows why vector search is off, switches it, and keeps searching by words without the model', async () => {
    await run(['add', 'Use TanStack Query for client state', '--type', 'decision']);
    const status = await run(['vectors', 'status']);
    expect(status).toMatch(/vector search: off \(The embedding model is not on disk yet\.\)/);
    expect(status).toMatch(/sqlite-vec: v\d/);
    expect(status).toContain('vectors: 0 stored, 1 waiting');
    expect(JSON.parse(await run(['vectors', 'status', '--json']))).toMatchObject({ enabled: true, extension: true, modelPresent: false, pending: 1 });
    expect(await run(['doctor'])).toMatch(/vectors: off \(The embedding model is not on disk yet\.\); 0 stored, 1 waiting, model missing/);

    expect(await run(['vectors', 'off'])).toBe('vector search off');
    expect(await run(['vectors', 'status'])).toMatch(/vector search: off \(Vector search is switched off\.\)/);
    expect(await run(['embed'])).toContain('vector search is off');
    expect(await run(['vectors', 'on'])).toBe('vector search on');
    expect(await run(['search', 'tanstack'])).toContain('TanStack Query');
  });
});

describe('acc memory pairs prune', () => {
  function seed() {
    const db = openDatabase(path.join(root, 'acc-home', 'acc.db'));
    const ids = new Map<string, string>();
    const add = (name: string, status: string) => {
      const id = addMemory(db, { text: `text of ${name}`, type: 'fact', scope: 'global', method: 'agent' }).memory.id;
      db.$sqlite.prepare('UPDATE memories SET status = ? WHERE id = ?').run(status, id);
      ids.set(name, id);
    };
    add('live-a', 'active');
    add('live-b', 'pending');
    add('gone-a', 'archived');
    add('gone-b', 'superseded');
    const pair = db.$sqlite.prepare("INSERT INTO memory_conflicts (new_id, old_id, kind, status, created_at) VALUES (?, ?, ?, 'open', '2026-12-01T00:00:00Z')");
    const [la, lb, ga, gb] = ['live-a', 'live-b', 'gone-a', 'gone-b'].map((name) => ids.get(name)!) as [string, string, string, string];
    pair.run(lb, la, 'review');
    pair.run(la, ga, 'review');
    pair.run(gb, la, 'review');
    pair.run(lb, gb, 'replace');
    closeDatabase(db);
  }

  it('prints what it would close with --dry-run, then closes only the stale pairs', async () => {
    await run(['list']);
    seed();
    expect(await run(['pairs', 'prune', '--dry-run'])).toBe(
      'would close 3 stale pairs (1 replace, 2 review); 1 pairs with both memories live stay open. Nothing was changed.'
    );
    expect(await run(['pairs', 'prune', '--dry-run'])).toContain('would close 3');
    expect(await run(['pairs', 'prune', '--kind', 'replace'])).toMatch(/^closed 1 stale pairs \(1 replace\)/);
    expect(await run(['pairs', 'prune'])).toMatch(
      /^closed 2 stale pairs \(2 review\); \d+ memories lost their conflict flag; 1 pairs with both memories live stay open$/
    );
    expect(await run(['pairs', 'prune'])).toMatch(/^closed 0 stale pairs/);
  });

  it('rejects an unknown kind and prints usage for another subcommand', async () => {
    await expect(run(['pairs', 'prune', '--kind', 'other'])).rejects.toThrow(/--kind must be/);
    expect(await run(['pairs'])).toContain('acc memory pairs prune');
  });
});
