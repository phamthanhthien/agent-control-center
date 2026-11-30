import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../../client.js';
import { setContentState } from '../../sessions/content.js';
import { addMemory, getMemory, listMemories, setMemorySetting } from '../index.js';
import type { Runner } from './llm.js';
import { applyReview, getReviews, parseReviews, planReview, reviewAll, reviewBatch, reviewCandidates, ReviewError } from './review.js';

const NOW = Date.parse('2026-11-28T10:00:00.000Z');
const FAKE_TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
let db: AccDatabase;

function repo(id: string): void {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(id, `/tmp/${id}`);
}

function pending(text: string, workspace = 'repo-a'): string {
  return addMemory(db, { text, type: 'decision', scope: 'repo', workspace, method: 'llm', status: 'pending' }).memory.id;
}

/** A CLI stand-in. Each answer is a function of the prompt, so tests can answer for the labels it contains. */
function fakeRunner(answer: (prompt: string, call: number) => string | Error): { runner: Runner; prompts: string[] } {
  const prompts: string[] = [];
  const runner: Runner = (_command, args) => {
    if (args[0] === 'whoami' || args[0] === 'status') return { status: 0, stdout: 'Logged in as test', stderr: '' };
    const prompt = args[args.length - 1]!;
    prompts.push(prompt);
    const next = answer(prompt, prompts.length);
    if (next instanceof Error) return { status: 1, stdout: '', stderr: next.message };
    return { status: 0, stdout: next, stderr: '' };
  };
  return { runner, prompts };
}

const labelsOf = (prompt: string): string[] => [...prompt.split('--- EXISTING MEMORIES')[0]!.matchAll(/^(M\d+) /gm)].map((m) => m[1]!);
const allKeep = (prompt: string): string => JSON.stringify(labelsOf(prompt).map((id) => ({ id, tag: 'keep', reason: 'lasting decision', confidence: 0.8 })));

beforeEach(() => {
  db = openDatabase(':memory:');
  repo('repo-a');
  repo('repo-b');
});
afterEach(() => closeDatabase(db));

describe('parseReviews', () => {
  const labels = new Set(['M1', 'M2', 'M3']);
  const known = new Set(['M1', 'M2', 'M3', 'A1']);

  it('reads a fenced, ANSI-coloured answer with a trailing comma', () => {
    const out = parseReviews('\u001b[0m```json\n[{"id":"M1","tag":"keep","reason":"ok",},]\n```', labels, known);
    expect(out.items).toEqual([{ id: 'M1', tag: 'keep', reason: 'ok', confidence: 0.5, target: null, text: null }]);
  });

  it('drops unknown labels, duplicates, bad tags, a merge without a valid target and a rewrite without text', () => {
    const out = parseReviews(
      JSON.stringify([
        { id: 'M9', tag: 'keep', reason: 'x' },
        { id: 'M1', tag: 'keep', reason: 'x' },
        { id: 'M1', tag: 'reject', reason: 'again' },
        { id: 'M2', tag: 'maybe', reason: 'x' },
        { id: 'M2', tag: 'merge', reason: 'x', target: 'Z7' },
        { id: 'M3', tag: 'merge', reason: 'x', target: 'M3' },
        { id: 'M3', tag: 'rewrite', reason: 'x' },
        { id: 'M3', tag: 'rewrite', reason: 'x', text: 'y'.repeat(301) },
      ]),
      labels,
      known
    );
    expect(out.items.map((item) => item.id)).toEqual(['M1']);
    expect(out.dropped).toBe(7);
  });

  it('keeps the target of a merge and the text of a rewrite, and clamps confidence', () => {
    const out = parseReviews(
      JSON.stringify([
        { id: 'M1', tag: 'merge', reason: 'same', target: 'a1', confidence: 4 },
        { id: 'M2', tag: 'rewrite', reason: 'vague', text: 'Use pnpm for installs.', target: 'A1' },
      ]),
      labels,
      known
    );
    expect(out.items[0]).toMatchObject({ tag: 'merge', target: 'A1', confidence: 1 });
    expect(out.items[1]).toMatchObject({ tag: 'rewrite', text: 'Use pnpm for installs.', target: null });
  });

  it('reports an answer with no JSON', () => {
    expect(parseReviews('I could not do that', labels, known).error).toMatch(/no JSON/);
  });
});

describe('reviewBatch', () => {
  it('tags the pending memories, stores the tags and changes no status', () => {
    const a = pending('Use pnpm workspaces for every package of this repo.');
    const b = pending('Today the build was running in a terminal.');
    const { runner } = fakeRunner(() =>
      JSON.stringify([
        { id: 'M1', tag: 'keep', reason: 'lasting decision', confidence: 0.9 },
        { id: 'M2', tag: 'reject', reason: 'task status', confidence: 0.7 },
      ])
    );
    const result = reviewBatch(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    expect(result).toMatchObject({ status: 'ok', reviewed: 2, remaining: 0, tags: { keep: 1, reject: 1, merge: 0, rewrite: 0 } });
    const reviews = getReviews(db, [a, b]);
    expect(reviews.get(a)).toMatchObject({ tag: 'keep', tool: 'kiro', memoryVersion: 1, appliedAt: null });
    expect(reviews.get(b)).toMatchObject({ tag: 'reject', reason: 'task status' });
    expect(getMemory(db, a)!.status).toBe('pending');
    expect(getMemory(db, b)!.status).toBe('pending');
  });

  it('sends 25 memories per call, one repo per call, and counts each call against the daily limit', () => {
    const words = [
      'alpha',
      'bravo',
      'charlie',
      'delta',
      'echo',
      'foxtrot',
      'golf',
      'hotel',
      'india',
      'juliet',
      'kilo',
      'lima',
      'mike',
      'november',
      'oscar',
      'papa',
      'quebec',
      'romeo',
      'sierra',
      'tango',
      'uniform',
      'victor',
      'whiskey',
      'xray',
      'yankee',
      'zulu',
      'amber',
      'basalt',
      'cobalt',
      'dune',
    ];
    words.forEach((word, i) => pending(`The ${word} service owns the ${words[(i + 7) % 30]} queue and the ${words[(i + 13) % 30]} cache.`));
    pending('Repo b decides to keep the release notes in docs.', 'repo-b');
    const { runner, prompts } = fakeRunner(allKeep);
    const total = reviewAll(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    expect(total).toMatchObject({ batches: 3, reviewed: 31, remaining: 0, status: 'done' });
    expect(prompts.map((prompt) => labelsOf(prompt).length).sort((x, y) => y - x)).toEqual([25, 5, 1]);
    expect(planReview(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' })).toMatchObject({ total: 0, used: 3, limit: 20, remaining: 17 });
  });

  it('skips reviewed memories, unless asked to review again', () => {
    const id = pending('Always run the linter before committing in this repo.');
    const { runner, prompts } = fakeRunner(allKeep);
    reviewAll(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    expect(prompts).toHaveLength(1);
    expect(reviewCandidates(db)).toHaveLength(0);
    reviewAll(db, { accHome: '/tmp', now: NOW + 60_000, runner, provider: 'kiro' });
    expect(prompts).toHaveLength(1);
    const again = reviewAll(db, { accHome: '/tmp', now: NOW + 120_000, runner, provider: 'kiro', again: true });
    expect(prompts).toHaveLength(2);
    expect(again).toMatchObject({ batches: 1, reviewed: 1, remaining: 0 });
    expect(getReviews(db, [id]).get(id)!.reviewedAt).toBe(new Date(NOW + 120_000).toISOString());
  });

  it('reviews a memory again after its text was edited', () => {
    const id = pending('The repo uses vitest for unit tests of the db package.');
    const { runner } = fakeRunner(allKeep);
    reviewAll(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    db.$sqlite.prepare('UPDATE memories SET version = 2 WHERE id = ?').run(id);
    expect(getReviews(db, [id]).size).toBe(0);
    expect(reviewCandidates(db)).toHaveLength(1);
  });

  it('stops at the daily limit and says so', () => {
    ['red lamp', 'green door', 'blue table'].forEach((x) => pending(`Keep the ${x} folder out of the published package files.`));
    setMemorySetting(db, '*', 'daily_llm_limit', 0);
    const { runner, prompts } = fakeRunner(allKeep);
    const result = reviewAll(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    expect(result).toMatchObject({ status: 'limit', reviewed: 0, remaining: 3 });
    expect(prompts).toHaveLength(0);
  });

  it('records a failed call without tagging anything', () => {
    const id = pending('Prefer small commits with a Conventional Commits subject.');
    const { runner } = fakeRunner(() => new Error('boom'));
    const result = reviewBatch(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    expect(result.status).toBe('error');
    expect(getReviews(db, [id]).size).toBe(0);
    const row = db.$sqlite.prepare("SELECT status, tool FROM memory_extract_runs WHERE method = 'review'").get() as { status: string; tool: string };
    expect(row).toEqual({ status: 'error', tool: 'kiro' });
  });

  it('reports a tool that is not installed or logged in', () => {
    pending('Use the shared tsconfig of the monorepo in every package.');
    const runner: Runner = () => ({ status: null, stdout: '', stderr: '', error: 'not installed' });
    const result = reviewBatch(db, { accHome: '/tmp', now: NOW, runner, provider: 'cursor' });
    expect(result.status).toBe('unavailable');
    expect(planReview(db, { accHome: '/tmp', now: NOW, runner, provider: 'cursor' }).blocked).toMatch(/not installed/);
  });

  it('redacts secrets and the home folder before the text leaves', () => {
    pending(`The deploy script reads ${FAKE_TOKEN} and lives in ${process.env.HOME ?? '/Users/nobody'}/bin/deploy.`);
    const { runner, prompts } = fakeRunner(allKeep);
    reviewBatch(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    expect(prompts[0]).not.toContain(FAKE_TOKEN);
    if (process.env.HOME && process.env.HOME.length > 3) expect(prompts[0]).not.toContain(process.env.HOME);
  });

  it('never sends memories of a repo that keeps no content, or of the unassigned bucket', () => {
    repo('unassigned');
    pending('Decision of a repo that keeps no session content at all.', 'repo-b');
    pending('Decision of an import that belongs to no repo at all.', 'unassigned');
    setContentState(db, 'repo-b', 'off');
    const { runner, prompts } = fakeRunner(allKeep);
    expect(reviewAll(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' })).toMatchObject({ batches: 0, status: 'done', remaining: 0 });
    expect(prompts).toHaveLength(0);
  });

  it('dry run builds the prompt and calls nothing', () => {
    pending('Use zod to validate every input at the trust boundary.');
    const { runner, prompts } = fakeRunner(allKeep);
    const result = reviewBatch(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro', dryRun: true });
    expect(result.prompt).toContain('M1 [decision] Use zod');
    expect(prompts).toHaveLength(0);
    expect(db.$sqlite.prepare("SELECT COUNT(*) AS n FROM memory_extract_runs WHERE method = 'review'").get()).toEqual({ n: 0 });
  });
});

describe('applyReview', () => {
  it('rewrites the text, keeps the memory pending and marks the review applied', () => {
    const id = pending('It was changed because of the thing we saw earlier today.');
    const { runner } = fakeRunner(() =>
      JSON.stringify([{ id: 'M1', tag: 'rewrite', reason: 'vague', text: 'The cache key includes the locale, so pages differ per locale.' }])
    );
    reviewBatch(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    const memory = applyReview(db, id);
    expect(memory).toMatchObject({ text: 'The cache key includes the locale, so pages differ per locale.', status: 'pending', version: 2 });
    expect(getReviews(db, [id]).get(id)).toMatchObject({ tag: 'rewrite', memoryVersion: 2 });
    expect(getReviews(db, [id]).get(id)!.appliedAt).not.toBeNull();
    expect(() => applyReview(db, id)).toThrow(ReviewError);
  });

  it('merges into the target memory and leaves the other as superseded', () => {
    const keep = addMemory(db, {
      text: 'Use pnpm to install dependencies in this monorepo.',
      type: 'convention',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'user',
    }).memory.id;
    const dup = pending('Dependencies are installed with pnpm, never npm or yarn here.');
    const { runner, prompts } = fakeRunner(() => JSON.stringify([{ id: 'M1', tag: 'merge', reason: 'same as A1', target: 'A1' }]));
    reviewBatch(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    expect(prompts[0]).toContain('A1 [convention] Use pnpm');
    expect(getReviews(db, [dup]).get(dup)).toMatchObject({ tag: 'merge', targetId: keep });
    applyReview(db, dup);
    expect(getMemory(db, dup)).toMatchObject({ status: 'superseded', supersededBy: keep });
    expect(getMemory(db, keep)!.count).toBe(2);
  });

  it('refuses a keep, and a memory with no review', () => {
    const id = pending('Run the type check before every push to the main branch.');
    expect(() => applyReview(db, id)).toThrow(/no current review/);
    const { runner } = fakeRunner(allKeep);
    reviewBatch(db, { accHome: '/tmp', now: NOW, runner, provider: 'kiro' });
    expect(() => applyReview(db, id)).toThrow(/Only a rewrite or a merge/);
    expect(listMemories(db, { status: 'pending' }).total).toBe(1);
  });
});
