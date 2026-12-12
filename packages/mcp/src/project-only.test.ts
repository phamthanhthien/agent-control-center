import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, writeProjectOnly } from '@acc/db';
import { getPrompt, getRules, getSkill, listPrompts, readResource, scopedRegistry, searchContent } from './tools.js';
import { memorySaveTool } from './memory.js';

const saved = process.env.ACC_HOME;
let fixture: string;
let accHome: string;

function put(base: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
  writeFileSync(path.join(base, file), text);
}

function setProjectOnly(workspace: string, on: boolean, keep: { kind: 'rule' | 'skill' | 'prompt' | 'memory'; id: string }[] = []): void {
  const db = openDatabase(path.join(accHome, 'acc.db'));
  try {
    writeProjectOnly(db, workspace, on, keep);
  } finally {
    closeDatabase(db);
  }
}

beforeEach(() => {
  fixture = mkdtempSync(path.join(tmpdir(), 'acc-po-root-'));
  accHome = mkdtempSync(path.join(tmpdir(), 'acc-po-home-'));
  process.env.ACC_HOME = accHome;
  put(fixture, 'acc.config.yaml', 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
  put(fixture, 'registry/rules/a.md', '---\nid: docs-english\ntitle: Docs\nactivation: always\n---\nWrite docs in English.\n');
  put(fixture, 'registry/rules/c.md', '---\nid: commit-rules\ntitle: Commits\nactivation: always\n---\nUse conventional commits for English.\n');
  put(fixture, 'registry/rules/b.md', '---\nid: locked-one\ntitle: Locked\nactivation: always\ncritical: true\nlocked: true\n---\nAlways English.\n');
  put(fixture, 'registry/skills/daily-report/SKILL.md', '---\nname: daily-report\ndescription: Report\n---\nDo it in English.\n');
  put(fixture, 'registry/prompts/plan.md', '---\nid: plan-review\ntitle: Plan review\n---\nReview the plan in English.\n');
  // The project's own rule, written where `acc rules` keeps it.
  put(accHome, 'project/alpha/corp.md', '---\nid: corp-standard\ntitle: Corp standard\nactivation: always\n---\nCompany standard in English.\n');
  const db = openDatabase(path.join(accHome, 'acc.db'));
  const insert = db.$sqlite.prepare(
    "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
  );
  insert.run('alpha', '/tmp/alpha');
  insert.run('beta', '/tmp/beta');
  closeDatabase(db);
});

afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
});

const ids = (rules: { id: string }[]): string[] => rules.map((rule) => rule.id).sort();

describe('MCP in project-only mode', () => {
  it('serves everything while the mode is off', () => {
    expect(ids(getRules(fixture, {}, { workspaceId: 'alpha' }).rules)).toEqual(['commit-rules', 'corp-standard', 'docs-english', 'locked-one']);
    expect(JSON.stringify(getSkill(fixture, 'daily-report', { workspaceId: 'alpha' }))).toContain('Do it');
  });

  it('hides global rules, skills and prompts, keeps project rules and locked rules', () => {
    setProjectOnly('alpha', true);
    const scope = { workspaceId: 'alpha' };
    expect(ids(getRules(fixture, {}, scope).rules)).toEqual(['corp-standard', 'locked-one']);
    expect(JSON.stringify(getSkill(fixture, 'daily-report', scope))).toContain('unknown skill');
    expect(listPrompts(fixture, scope).prompts.map((prompt) => prompt.id)).not.toContain('daily-report');
    expect(listPrompts(fixture, scope).prompts.map((prompt) => prompt.id)).not.toContain('plan-review');
    expect(JSON.stringify(getPrompt(fixture, 'plan-review', scope))).toContain('unknown prompt');
    expect(JSON.stringify(readResource(fixture, 'acc://rules/docs-english', scope))).toContain('unknown rule');
    expect(JSON.stringify(readResource(fixture, 'acc://rules/corp-standard', scope))).toContain('Company standard');
  });

  it('search finds project content and not global content', () => {
    setProjectOnly('alpha', true);
    const hits = JSON.stringify(searchContent(fixture, 'English', undefined, { workspaceId: 'alpha' }));
    expect(hits).toContain('corp-standard');
    expect(hits).not.toContain('docs-english');
    expect(hits).not.toContain('daily-report');
    expect(hits).not.toContain('plan-review');
  });

  it('lets the allowlist through, per kind', () => {
    setProjectOnly('alpha', true, [
      { kind: 'rule', id: 'commit-rules' },
      { kind: 'skill', id: 'daily-report' },
      { kind: 'prompt', id: 'plan-review' },
    ]);
    const scope = { workspaceId: 'alpha' };
    expect(ids(getRules(fixture, {}, scope).rules)).toEqual(['commit-rules', 'corp-standard', 'locked-one']);
    expect(JSON.stringify(getSkill(fixture, 'daily-report', scope))).toContain('Do it');
    expect(JSON.stringify(getPrompt(fixture, 'plan-review', scope))).toContain('Review the plan');
    expect(JSON.stringify(searchContent(fixture, 'English', undefined, scope))).toContain('commit-rules');
  });

  it('does not change another workspace or the unscoped server', () => {
    setProjectOnly('alpha', true);
    expect(ids(getRules(fixture, {}, { workspaceId: 'beta' }).rules)).toContain('docs-english');
    expect(ids(scopedRegistry(fixture, {}).rules.map((rule) => ({ id: rule.id })))).toContain('docs-english');
  });

  it('stores a memory the agent saves as global in the repo scope while the mode is on', async () => {
    setProjectOnly('alpha', true);
    const result = await memorySaveTool(
      { workspaceId: 'alpha' },
      { text: 'Use the company logger everywhere', type: 'convention', scope: 'global' },
      new Set()
    );
    expect(result).toMatchObject({ saved: true, scope: 'repo' });
  });
});
