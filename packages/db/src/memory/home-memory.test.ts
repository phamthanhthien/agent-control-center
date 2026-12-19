import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import { archiveWorkspace, undeleteWorkspace } from '../registry/trash.js';
import { HOME_MEMORY_MAX_LINES, parseHomeMemoryLines, proposeHomeMemories, syncHomeMemories, type HomeMemoryFileInput } from './home-memory.js';
import { addMemory, approveMemory, forgetMemory, getMemory } from './store.js';

let dir: string;
let db: AccDatabase;
const opened: AccDatabase[] = [];

function open(name: string): AccDatabase {
  const next = openDatabase(path.join(dir, `${name}.db`));
  opened.push(next);
  return next;
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-home-memory-'));
  db = open('acc');
});

afterEach(() => {
  for (const item of opened.splice(0)) closeDatabase(item);
  rmSync(dir, { recursive: true, force: true });
});

const line = (id: string, text: string, type = 'fact', extra: Record<string, unknown> = {}): string => JSON.stringify({ id, text, type, ...extra });
const file = (key: string, rows: string[], workspaces: string[] = []): HomeMemoryFileInput => ({
  key,
  file: `memory/${key}.jsonl`,
  content: rows.join('\n'),
  workspaces,
});
// Built from parts so no secret scanner mistakes the test for a leak.
const FAKE_TOKEN = `ghp_${'A1b2'.repeat(8)}`;

const rows = (sql: string, ...args: string[]): Record<string, unknown>[] => db.$sqlite.prepare(sql).all(...args) as Record<string, unknown>[];
const count = (sql: string, ...args: string[]): number => (db.$sqlite.prepare(sql).get(...args) as { n: number }).n;

describe('parseHomeMemoryLines', () => {
  it('reads valid lines and reports each bad one with its position', () => {
    const parsed = parseHomeMemoryLines(
      [
        line('A1', 'Use the shared table component for lists'),
        '',
        'not json',
        '[1, 2]',
        JSON.stringify({ text: 'no id here for this one', type: 'fact' }),
        line('A2', 'Bad type here for this line', 'opinion'),
        line('A1', 'Same id used a second time in the file'),
        line('A3', ' '),
        line('A4', 'x'.repeat(301)),
        line('../etc', 'An id that is not a plain id at all'),
        line('A5', 'Keep the build green before merging', 'convention'),
      ].join('\r\n'),
      'memory/x.jsonl'
    );
    expect(parsed.lines.map((item) => item.id)).toEqual(['A1', 'A5']);
    expect(parsed.problems).toHaveLength(8);
    expect(parsed.problems[0]).toBe('memory/x.jsonl:3: not JSON');
    expect(parsed.problems.some((item) => item.includes(':7: id A1 is already used'))).toBe(true);
  });

  it('redacts a secret in the text', () => {
    const parsed = parseHomeMemoryLines(line('A1', `Deploy with token ${FAKE_TOKEN} from CI`), 'memory/x.jsonl');
    expect(parsed.lines[0]?.text).not.toContain(FAKE_TOKEN);
    expect(parsed.lines[0]?.text).toContain('[REDACTED');
  });

  it('stops after the line limit', () => {
    const many = Array.from({ length: HOME_MEMORY_MAX_LINES + 5 }, (_, index) => line(`M${index}`, `Memory number ${index} says something`)).join('\n');
    const parsed = parseHomeMemoryLines(many, 'memory/x.jsonl');
    expect(parsed.lines).toHaveLength(HOME_MEMORY_MAX_LINES);
    expect(parsed.problems.at(-1)).toContain('more than');
  });
});

describe('syncHomeMemories', () => {
  it('adds active home memories to the matching workspace and to global', () => {
    const result = syncHomeMemories(db, {
      homeId: 'acme',
      files: [
        file('shop-web', [line('R1', 'The export button reuses the shared table component', 'decision')], ['shop']),
        file('global', [line('G1', 'Write commit messages in the imperative mood', 'convention')]),
      ],
    });
    expect(result).toMatchObject({ created: 2, known: 0, removed: 0, waiting: 0 });
    const memories = rows('SELECT text, type, scope, origin_workspace AS ws, status, origin_method AS method, pinned, confidence FROM memories ORDER BY scope');
    expect(memories).toEqual([
      {
        text: 'Write commit messages in the imperative mood',
        type: 'convention',
        scope: 'global',
        ws: null,
        status: 'active',
        method: 'home',
        pinned: 0,
        confidence: 0.85,
      },
      {
        text: 'The export button reuses the shared table component',
        type: 'decision',
        scope: 'repo',
        ws: 'shop',
        status: 'active',
        method: 'home',
        pinned: 0,
        confidence: 0.85,
      },
    ]);
    expect(count("SELECT COUNT(*) AS n FROM memory_versions WHERE changed_by = 'import'")).toBe(2);
  });

  it('uses only the id, text and type of a line, whatever else it claims', () => {
    syncHomeMemories(db, {
      homeId: 'acme',
      files: [
        file('global', [
          line('G1', 'Prefer small pull requests over large ones', 'lesson', {
            status: 'pending',
            pinned: true,
            confidence: 0.1,
            originMethod: 'user',
            scope: 'repo',
          }),
        ]),
      ],
    });
    expect(rows('SELECT status, pinned, scope, origin_method AS method, confidence FROM memories')).toEqual([
      { status: 'active', pinned: 0, scope: 'global', method: 'home', confidence: 0.85 },
    ]);
  });

  it('adds nothing the second time and does not raise the count of a memory', () => {
    const input = { homeId: 'acme', files: [file('shop-web', [line('R1', 'Run the type check before every push')], ['shop'])] };
    expect(syncHomeMemories(db, input).created).toBe(1);
    const again = syncHomeMemories(db, input);
    expect(again).toMatchObject({ created: 0, known: 1, removed: 0 });
    expect(count('SELECT COUNT(*) AS n FROM memories')).toBe(1);
    expect(count('SELECT count AS n FROM memories')).toBe(1);
    expect(count('SELECT COUNT(*) AS n FROM home_memories')).toBe(1);
  });

  it('leaves a memory this machine already has alone, and never forgets it when the line goes', () => {
    const own = addMemory(db, { text: 'Run the type check before every push', type: 'fact', scope: 'repo', workspace: 'shop' }).memory;
    const first = syncHomeMemories(db, { homeId: 'acme', files: [file('shop-web', [line('R1', 'Run the type check before every push')], ['shop'])] });
    expect(first).toMatchObject({ created: 0, known: 1 });
    expect(count('SELECT COUNT(*) AS n FROM memories')).toBe(1);
    expect(getMemory(db, own.id)?.count).toBe(1);
    const gone = syncHomeMemories(db, { homeId: 'acme', files: [file('shop-web', [], ['shop'])] });
    expect(gone.removed).toBe(0);
    expect(getMemory(db, own.id)?.status).toBe('active');
  });

  it('forgets a home memory whose line left the file and keeps the others', () => {
    const keep = line('R1', 'Use the shared table component for lists');
    const drop = line('R2', 'Avoid default exports in shared packages');
    const input = (rowsOf: string[]) => ({ homeId: 'acme', files: [file('shop-web', rowsOf, ['shop'])] });
    syncHomeMemories(db, input([keep, drop]));
    const result = syncHomeMemories(db, input([keep]));
    expect(result).toMatchObject({ created: 0, removed: 1 });
    expect(rows('SELECT text, status FROM memories ORDER BY text')).toEqual([
      { text: 'Avoid default exports in shared packages', status: 'forgotten' },
      { text: 'Use the shared table component for lists', status: 'active' },
    ]);
    expect(count('SELECT COUNT(*) AS n FROM home_memories')).toBe(1);
    // A second pass has nothing left to remove.
    expect(syncHomeMemories(db, input([keep])).removed).toBe(0);
  });

  it('forgets the memories of a file that was deleted, but not of one that could not be read', () => {
    const files = [
      file('shop-web', [line('R1', 'Use the shared table component for lists')], ['shop']),
      file('global', [line('G1', 'Write commit messages in the imperative mood')]),
    ];
    syncHomeMemories(db, { homeId: 'acme', files });
    expect(syncHomeMemories(db, { homeId: 'acme', files: [], untouched: ['shop-web', 'global'] }).removed).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE status = 'active'")).toBe(2);
    expect(syncHomeMemories(db, { homeId: 'acme', files: [], untouched: ['global'] }).removed).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE status = 'active'")).toBe(1);
    expect(syncHomeMemories(db, { homeId: 'acme', files: [] }).removed).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE status = 'active'")).toBe(0);
  });

  it('does not bring back a memory the person forgot', () => {
    const input = { homeId: 'acme', files: [file('shop-web', [line('R1', 'Use the shared table component for lists')], ['shop'])] };
    const created = syncHomeMemories(db, input);
    forgetMemory(db, created.ids[0] as string);
    expect(syncHomeMemories(db, input)).toMatchObject({ created: 0, known: 1 });
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE status = 'active'")).toBe(0);
  });

  it('keeps lines of a repo this machine does not have until a workspace matches', () => {
    const rowsOf = [line('R1', 'Use the shared table component for lists'), line('R2', 'Avoid default exports in shared packages')];
    const waiting = syncHomeMemories(db, { homeId: 'acme', files: [file('shop-web', rowsOf)] });
    expect(waiting).toMatchObject({ created: 0, waiting: 2 });
    expect(count('SELECT COUNT(*) AS n FROM memories')).toBe(0);
    expect(syncHomeMemories(db, { homeId: 'acme', files: [file('shop-web', rowsOf, ['shop'])] }).created).toBe(2);
  });

  it('adds a memory to each workspace that matches the manifest', () => {
    const result = syncHomeMemories(db, {
      homeId: 'acme',
      files: [file('shop-web', [line('R1', 'Use the shared table component for lists')], ['shop', 'shop-2'])],
    });
    expect(result.created).toBe(2);
    expect(rows('SELECT origin_workspace AS ws FROM memories ORDER BY ws')).toEqual([{ ws: 'shop' }, { ws: 'shop-2' }]);
    // The workspace that joins later gets its own copy, and the first one is not touched.
    const later = syncHomeMemories(db, {
      homeId: 'acme',
      files: [file('shop-web', [line('R1', 'Use the shared table component for lists')], ['shop', 'shop-2', 'shop-3'])],
    });
    expect(later).toMatchObject({ created: 1, known: 2 });
  });

  it('keeps the memories of two homes apart', () => {
    syncHomeMemories(db, { homeId: 'acme', files: [file('global', [line('G1', 'Write commit messages in the imperative mood')])] });
    syncHomeMemories(db, { homeId: 'other', files: [file('global', [line('G1', 'Prefer composition over inheritance in components')])] });
    expect(syncHomeMemories(db, { homeId: 'other', files: [] }).removed).toBe(1);
    expect(rows("SELECT text FROM memories WHERE status = 'active'")).toEqual([{ text: 'Write commit messages in the imperative mood' }]);
  });

  it('skips a bad line without losing the good ones, and reports it', () => {
    const result = syncHomeMemories(db, { homeId: 'acme', files: [file('global', ['nope', line('G1', 'Write commit messages in the imperative mood')])] });
    expect(result.created).toBe(1);
    expect(result.warnings).toEqual(['memory/global.jsonl:1: not JSON']);
  });

  it('writes nothing when it fails half way', () => {
    db.$sqlite.exec('DROP TABLE home_memories');
    expect(() => syncHomeMemories(db, { homeId: 'acme', files: [file('global', [line('G1', 'Write commit messages in the imperative mood')])] })).toThrow();
    expect(count('SELECT COUNT(*) AS n FROM memories')).toBe(0);
  });

  it('follows its workspace into the trash and back', () => {
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('shop', ?, NULL, 'local', 'hybrid', '2026-12-01T00:00:00Z')"
      )
      .run(path.join(dir, 'shop'));
    const input = { homeId: 'acme', files: [file('shop-web', [line('R1', 'Use the shared table component for lists')], ['shop'])] };
    syncHomeMemories(db, input);
    archiveWorkspace(db, dir, 'shop');
    expect(count('SELECT COUNT(*) AS n FROM home_memories')).toBe(0);
    undeleteWorkspace(db, dir, 'shop');
    expect(count('SELECT COUNT(*) AS n FROM home_memories')).toBe(1);
    expect(syncHomeMemories(db, input)).toMatchObject({ created: 0, known: 1 });
  });
});

describe('proposeHomeMemories', () => {
  const seed = (): void => {
    const active = (text: string, workspace: string | null, extra: Record<string, unknown> = {}) => {
      const made = addMemory(db, { text, type: 'decision', scope: workspace ? 'repo' : 'global', workspace, status: 'active', ...extra }).memory;
      return made;
    };
    active('The export button reuses the shared table component', 'shop');
    active('Avoid default exports in shared packages', 'shop');
    active('Write commit messages in the imperative mood', null);
    active('The admin app uses a different router entirely', 'admin');
    addMemory(db, { text: 'A guess nobody confirmed yet about caching', type: 'fact', scope: 'repo', workspace: 'shop', status: 'pending', method: 'llm' });
  };

  it('offers active memories of matched workspaces, never pending ones or other repos', () => {
    seed();
    const proposals = proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'shop-web', workspaces: ['shop'], existing: '' }] });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.memories.map((item) => item.text)).toEqual([
      'The export button reuses the shared table component',
      'Avoid default exports in shared packages',
    ]);
    expect(proposals[0]?.lines).toHaveLength(2);
  });

  it('offers global memories only for the global target', () => {
    seed();
    const proposals = proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'global', workspaces: [], existing: '' }] });
    expect(proposals.map((item) => item.key)).toEqual(['global']);
    expect(proposals[0]?.memories.map((item) => item.text)).toEqual(['Write commit messages in the imperative mood']);
  });

  it('skips a workspace with no manifest match and a file with nothing new', () => {
    seed();
    expect(proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'ghost', workspaces: [], existing: '' }] })).toEqual([]);
    const first = proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'shop-web', workspaces: ['shop'], existing: '' }] });
    const existing = `${first[0]?.lines.join('\n')}\n`;
    expect(proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'shop-web', workspaces: ['shop'], existing }] })).toEqual([]);
  });

  it('skips a memory whose text is already in the file under another id', () => {
    seed();
    const existing = `${line('OTHER', 'The export button reuses the shared table component', 'decision')}\n`;
    const proposals = proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'shop-web', workspaces: ['shop'], existing }] });
    expect(proposals[0]?.memories.map((item) => item.text)).toEqual(['Avoid default exports in shared packages']);
  });

  it('never offers a memory that came from a home', () => {
    syncHomeMemories(db, { homeId: 'acme', files: [file('shop-web', [line('R1', 'Use the shared table component for lists')], ['shop'])] });
    expect(proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'shop-web', workspaces: ['shop'], existing: '' }] })).toEqual([]);
  });

  it('writes the export record shape without anything private to this machine', () => {
    const memory = addMemory(db, {
      text: 'Use the shared table component',
      type: 'decision',
      scope: 'repo',
      workspace: 'shop',
      pinned: true,
      source: { sessionId: 'S-1', eventId: 'E-1' },
    }).memory;
    const proposals = proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'shop-web', workspaces: ['shop'], existing: '' }] });
    const record = JSON.parse(proposals[0]?.lines[0] as string) as Record<string, unknown>;
    expect(record).toMatchObject({
      id: memory.id,
      text: 'Use the shared table component',
      type: 'decision',
      scope: 'repo',
      originWorkspace: 'shop-web',
      status: 'active',
      pinned: false,
      versions: [],
      sources: [],
      entities: [],
      lastUsedAt: null,
      deleteProposedAt: null,
    });
    expect(JSON.stringify(record)).not.toContain('S-1');
    expect(JSON.stringify(record)).not.toContain('"shop"');
  });

  it('never writes a secret that reached the database', () => {
    const memory = addMemory(db, { text: 'Use the shared table component', type: 'decision', scope: 'repo', workspace: 'shop' }).memory;
    db.$sqlite.prepare('UPDATE memories SET text = ? WHERE id = ?').run(`Deploy with ${FAKE_TOKEN} from CI`, memory.id);
    const proposals = proposeHomeMemories(db, { homeId: 'acme', targets: [{ key: 'shop-web', workspaces: ['shop'], existing: '' }] });
    expect(proposals[0]?.lines.join('\n')).not.toContain(FAKE_TOKEN);
    expect(proposals[0]?.memories[0]?.text).toContain('[REDACTED');
  });

  it('leaves out a memory that is not approved yet', () => {
    const pending = addMemory(db, {
      text: 'Use the shared table component',
      type: 'decision',
      scope: 'repo',
      workspace: 'shop',
      status: 'pending',
      method: 'llm',
    }).memory;
    const target = { key: 'shop-web', workspaces: ['shop'], existing: '' };
    expect(proposeHomeMemories(db, { homeId: 'acme', targets: [target] })).toEqual([]);
    approveMemory(db, pending.id);
    expect(proposeHomeMemories(db, { homeId: 'acme', targets: [target] })[0]?.memories).toHaveLength(1);
  });

  it('round-trips: what one machine proposes another machine imports, and the first one keeps its own', () => {
    seed();
    const proposals = proposeHomeMemories(db, {
      homeId: 'acme',
      targets: [
        { key: 'shop-web', workspaces: ['shop'], existing: '' },
        { key: 'global', workspaces: [], existing: '' },
      ],
    });
    const files = proposals.map((item) => file(item.key, item.lines, item.key === 'global' ? [] : ['web']));
    const other = open('other');
    const imported = syncHomeMemories(other, { homeId: 'acme', files });
    expect(imported.created).toBe(3);
    expect(other.$sqlite.prepare("SELECT origin_workspace AS ws, origin_method AS method FROM memories WHERE scope = 'repo' ORDER BY id").all()).toEqual([
      { ws: 'web', method: 'home' },
      { ws: 'web', method: 'home' },
    ]);
    const here = syncHomeMemories(db, { homeId: 'acme', files: proposals.map((item) => file(item.key, item.lines, item.key === 'global' ? [] : ['shop'])) });
    expect(here).toMatchObject({ created: 0, known: 3 });
  });
});
