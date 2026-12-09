import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, readProjectOnly, writeProjectOnly } from '@acc/db';
import { initAcc, syncRepo } from './engine.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };
let home: string;
let repo: string;
let fixture: string;

function put(base: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
  writeFileSync(path.join(base, file), text);
}

beforeEach(() => {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-po-'));
  home = path.join(root, 'acc');
  repo = path.join(root, 'app');
  mkdirSync(repo, { recursive: true });
  mkdirSync(path.join(root, 'home'), { recursive: true });
  process.env.ACC_HOME = home;
  process.env.HOME = path.join(root, 'home');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  // A registry that writes files (contentMode files), so skills are written too.
  fixture = path.join(root, 'registry-root');
  put(
    fixture,
    'acc.config.yaml',
    'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: files }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: kiro, use: builtin:kiro, enabled: true }\n'
  );
  put(
    fixture,
    'registry/bootstrap/acc-bootstrap.md',
    '---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\ntags: []\npriority: 0\n---\nCall get_rules.\n'
  );
  put(
    fixture,
    'registry/rules/line-endings.md',
    '---\nid: line-endings\ntitle: Line endings\nactivation: always\ncritical: true\nlocked: true\n---\nUse LF.\n'
  );
  put(
    fixture,
    'registry/rules/code-comments-english.md',
    '---\nid: code-comments-english\ntitle: English comments\nactivation: always\n---\nWrite comments in English.\n'
  );
  put(fixture, 'registry/rules/session-handoff.md', '---\nid: session-handoff\ntitle: Handoff\nactivation: always\n---\nResume first.\n');
  put(fixture, 'registry/skills/daily-report/SKILL.md', '---\nname: daily-report\ndescription: Daily report\n---\nWrite it.\n');
  put(fixture, 'registry/mcp/servers.yaml', "servers:\n  acc:\n    command: acc\n    args: ['mcp', 'serve']\n");
  initAcc(fixture);
  // The project's own rule, kept in ACC_HOME like `acc rules` does.
  mkdirSync(path.join(home, 'project', 'app'), { recursive: true });
  writeFileSync(path.join(home, 'project', 'app', 'corp.md'), '---\nid: corp-standard\ntitle: Corp standard\nactivation: always\n---\nCompany standard.\n');
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** Every file and link under the repo (git objects aside, the exclude file included), by path, with its exact bytes or link target. */
function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const rel = path.relative(repo, full).split(path.sep).join('/');
      if (rel === '.git' || (rel.startsWith('.git/') && rel !== '.git/info' && rel !== '.git/info/exclude')) continue;
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) out[rel] = `link:${readlinkSync(full)}`;
      else if (stat.isDirectory()) visit(full);
      else out[rel] = readFileSync(full).toString('latin1');
    }
  };
  visit(repo);
  return out;
}

function setMode(on: boolean, keep: { kind: 'rule' | 'skill' | 'prompt' | 'memory'; id: string }[] = []): void {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    writeProjectOnly(db, 'app', on, keep);
  } finally {
    closeDatabase(db);
  }
}

const has = (files: Record<string, string>, fragment: string): boolean => Object.keys(files).some((file) => file.includes(fragment));

describe('syncRepo in project-only mode', () => {
  it('writes global rules and skills while the mode is off', async () => {
    await syncRepo(repo, { accRoot: fixture });
    const files = snapshot();
    expect(has(files, 'code-comments-english')).toBe(true);
    expect(has(files, 'session-handoff')).toBe(true);
    expect(has(files, 'daily-report')).toBe(true);
    expect(has(files, 'corp-standard')).toBe(true);
  });

  it('removes the files of global rules and skills, keeps project, locked and allowlisted ones', async () => {
    await syncRepo(repo, { accRoot: fixture });
    setMode(true, [{ kind: 'rule', id: 'session-handoff' }]);
    const result = await syncRepo(repo, { accRoot: fixture });
    const files = snapshot();
    expect(has(files, 'code-comments-english')).toBe(false);
    expect(has(files, 'daily-report')).toBe(false);
    expect(has(files, 'session-handoff')).toBe(true);
    expect(has(files, 'corp-standard')).toBe(true);
    expect(has(files, 'line-endings')).toBe(true);
    expect(result.files.some((file) => file.path.includes('code-comments-english') && file.status === 'remove')).toBe(true);
    // The MCP entry is how the agent still reaches the project's content.
    expect(readFileSync(path.join(repo, '.cursor/mcp.json'), 'utf8')).toContain('"mcp"');
  });

  it('a preview writes nothing and reports the removals', async () => {
    await syncRepo(repo, { accRoot: fixture });
    const before = snapshot();
    const preview = await syncRepo(repo, { accRoot: fixture, dryRun: true, projectOnly: { on: true, keep: [] } });
    expect(snapshot()).toEqual(before);
    expect(preview.files.filter((file) => file.status === 'remove').map((file) => file.path)).toEqual(
      expect.arrayContaining([
        '.acc/rules/code-comments-english.md',
        '.cursor/rules/acc/code-comments-english.mdc',
        '.kiro/steering/acc-code-comments-english.md',
      ])
    );
    const db = openDatabase(path.join(home, 'acc.db'));
    expect(readProjectOnly(db, 'app').on).toBe(false);
    closeDatabase(db);
  });

  it('turning the mode off again restores the exact previous files', async () => {
    await syncRepo(repo, { accRoot: fixture });
    const before = snapshot();
    setMode(true, [{ kind: 'rule', id: 'session-handoff' }]);
    await syncRepo(repo, { accRoot: fixture });
    expect(snapshot()).not.toEqual(before);
    setMode(false);
    await syncRepo(repo, { accRoot: fixture });
    expect(snapshot()).toEqual(before);
  });

  it('never touches a file the owner edited or wrote themselves', async () => {
    await syncRepo(repo, { accRoot: fixture });
    // The owner's own rule next to ACC's, and a hand edit of an ACC source.
    mkdirSync(path.join(repo, '.cursor/rules'), { recursive: true });
    writeFileSync(path.join(repo, '.cursor/rules/mine.mdc'), 'my rule\n');
    writeFileSync(path.join(repo, 'AGENTS.md'), '# Team notes\n');
    const edited = path.join(repo, '.acc/rules/code-comments-english.md');
    writeFileSync(edited, 'edited by hand\n');
    setMode(true);
    const result = await syncRepo(repo, { accRoot: fixture });
    expect(readFileSync(path.join(repo, '.cursor/rules/mine.mdc'), 'utf8')).toBe('my rule\n');
    expect(readFileSync(path.join(repo, 'AGENTS.md'), 'utf8')).toBe('# Team notes\n');
    expect(readFileSync(edited, 'utf8')).toBe('edited by hand\n');
    expect(result.files.find((file) => file.path === '.acc/rules/code-comments-english.md')?.status).toBe('kept-modified');
    rmSync(edited);
  });

  it('keeps a workspace that is not in the mode as it was', async () => {
    await syncRepo(repo, { accRoot: fixture });
    const other = mkdtempSync(path.join(tmpdir(), 'acc-po-other-'));
    const otherRepo = path.join(other, 'other');
    mkdirSync(otherRepo);
    execFileSync('git', ['init', '-q'], { cwd: otherRepo });
    await syncRepo(otherRepo, { accRoot: fixture });
    setMode(true);
    await syncRepo(repo, { accRoot: fixture });
    await syncRepo(otherRepo, { accRoot: fixture });
    expect(readFileSync(path.join(otherRepo, '.acc/rules/code-comments-english.md'), 'utf8')).toContain('English');
  });
});
