import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../../client.js';
import { addMemory, getMemory, setMemorySetting } from '../index.js';
import { applyReviews, autoReviewPass, hasAutoReviewWork, reviewCallsToday, reviewUsage } from './autoReview.js';
import type { Runner } from './llm.js';
import { getReviews } from './review.js';

const NOW = Date.parse('2026-11-28T10:00:00.000Z');
let db: AccDatabase;
// Each memory gets its own creation time. Rows made in the same millisecond are ordered by their random
// ulid suffix, which would shuffle the M1..M4 labels the fake CLI answers by.
let tick = 0;

function repo(id: string): void {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(id, `/tmp/${id}`);
}

function pending(text: string, workspace = 'repo-a'): string {
  return addMemory(db, { text, type: 'decision', scope: 'repo', workspace, method: 'llm', status: 'pending', now: NOW - 3_600_000 + (tick += 1) * 1000 }).memory
    .id;
}

type Answer = (label: string, index: number) => Record<string, unknown>;

/** A CLI stand-in that answers every pending label of the prompt with `answer`. Records the commands it was started with. */
function fakeRunner(answer: Answer): { runner: Runner; prompts: string[]; commands: string[] } {
  const prompts: string[] = [];
  const commands: string[] = [];
  const runner: Runner = (command, args) => {
    commands.push(command);
    if (args[0] === 'whoami' || args[0] === 'status') return { status: 0, stdout: 'Logged in as test', stderr: '' };
    const prompt = args[args.length - 1]!;
    prompts.push(prompt);
    const labels = [...prompt.split('--- EXISTING MEMORIES')[0]!.matchAll(/^(M\d+) /gm)].map((m) => m[1]!);
    return { status: 0, stdout: JSON.stringify(labels.map((id, index) => ({ id, ...answer(id, index) }))), stderr: '' };
  };
  return { runner, prompts, commands };
}

const keep: Answer = () => ({ tag: 'keep', reason: 'lasting decision', confidence: 0.8 });
const count = (table: string): number => (db.$sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const status = (id: string): string => getMemory(db, id)!.status;

beforeEach(() => {
  db = openDatabase(':memory:');
  tick = 0;
  repo('repo-a');
  repo('repo-b');
  setMemorySetting(db, '*', 'llm_provider', 'kiro');
});
afterEach(() => closeDatabase(db));

describe('automatic review', () => {
  it('does nothing while auto_review is off (the default)', () => {
    const id = pending('Keep the red lamp folder out of the published package files.');
    const { runner, prompts } = fakeRunner(keep);
    expect(hasAutoReviewWork(db, NOW)).toBe(false);
    const result = autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(result.repos).toEqual([]);
    expect(prompts).toHaveLength(0);
    expect(status(id)).toBe('pending');
    expect(getReviews(db, [id]).size).toBe(0);
  });

  it('tag mode stores tags and leaves every memory pending', () => {
    setMemorySetting(db, '*', 'auto_review', 'tag');
    const ids = ['red lamp', 'green door'].map((x) => pending(`Keep the ${x} folder out of the published package files.`));
    expect(hasAutoReviewWork(db, NOW)).toBe(true);
    const { runner } = fakeRunner((_label, index) =>
      index === 0 ? { tag: 'keep', reason: 'lasting', confidence: 0.9 } : { tag: 'reject', reason: 'noise', confidence: 0.9 }
    );
    const result = autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(result.repos).toMatchObject([{ workspace: 'repo-a', mode: 'tag', provider: 'kiro', calls: 1, reviewed: 2, stop: 'done' }]);
    expect(result.repos[0]!.applied).toBeUndefined();
    const reviews = getReviews(db, ids);
    expect([...reviews.values()].map((r) => r.tag).sort()).toEqual(['keep', 'reject']);
    expect(ids.map(status)).toEqual(['pending', 'pending']);
    expect(hasAutoReviewWork(db, NOW)).toBe(false);
  });

  it('apply mode settles pending memories with the existing store functions', () => {
    setMemorySetting(db, '*', 'auto_review', 'apply');
    const target = addMemory(db, {
      text: 'Run pnpm test before every commit in this repo.',
      type: 'convention',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'llm',
      status: 'active',
    }).memory.id;
    const kept = pending('Use the shared tsconfig of the monorepo in every package.');
    const rejected = pending('The build was slow on my machine at lunch today.');
    const rewritten = pending('It is broken when the thing is run without the flag.');
    const merged = pending('Always run the pnpm test command before committing here.');
    const answers: Record<string, Record<string, unknown>> = {
      M1: { tag: 'keep', reason: 'lasting', confidence: 0.9 },
      M2: { tag: 'reject', reason: 'noise', confidence: 0.9 },
      M3: { tag: 'rewrite', reason: 'vague', confidence: 0.7, text: 'The export step fails when it runs without the --yes flag.' },
      M4: { tag: 'merge', reason: 'same as A1', confidence: 0.8, target: 'A1' },
    };
    const { runner } = fakeRunner((label) => answers[label]!);
    const result = autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(result.repos[0]!.applied).toEqual({ approved: 2, archived: 1, rewritten: 1, merged: 1, failed: 0 });
    expect(status(kept)).toBe('active');
    expect(status(rejected)).toBe('archived');
    expect(status(rewritten)).toBe('active');
    expect(getMemory(db, rewritten)!.text).toBe('The export step fails when it runs without the --yes flag.');
    expect(status(merged)).toBe('superseded');
    expect(getMemory(db, merged)!.supersededBy).toBe(target);
    // Archived, never deleted.
    expect(getMemory(db, rejected)).not.toBeNull();
    expect(db.$sqlite.prepare("SELECT COUNT(*) AS n FROM memories WHERE status = 'pending'").get()).toEqual({ n: 0 });
  });

  it('apply mode acts on tags that earlier tag-only runs left behind', () => {
    setMemorySetting(db, '*', 'auto_review', 'tag');
    const id = pending('Prefer small commits with a Conventional Commits subject.');
    const { runner, prompts } = fakeRunner(keep);
    autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(status(id)).toBe('pending');
    setMemorySetting(db, '*', 'auto_review', 'apply');
    expect(hasAutoReviewWork(db, NOW)).toBe(true);
    const result = autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(prompts).toHaveLength(1);
    expect(result.repos[0]!.applied).toMatchObject({ approved: 1 });
    expect(status(id)).toBe('active');
  });

  it('leaves a merge whose target is gone for a person', () => {
    setMemorySetting(db, '*', 'auto_review', 'apply');
    const target = addMemory(db, {
      text: 'Run pnpm test before every commit in this repo.',
      type: 'convention',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'llm',
      status: 'active',
    }).memory.id;
    const id = pending('Always run the pnpm test command before committing here.');
    const { runner } = fakeRunner(() => ({ tag: 'merge', reason: 'same', target: 'A1' }));
    db.$sqlite.prepare("UPDATE memories SET status = 'forgotten' WHERE id = ?").run(target);
    // With the only active memory forgotten there is no A1: the answer is dropped and the memory stays unreviewed.
    autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(status(id)).toBe('pending');
    expect(applyReviews(db, 'repo-a')).toMatchObject({ approved: 0, merged: 0 });
  });

  it('stops at the review limit even when the shared daily limit has room', () => {
    setMemorySetting(db, '*', 'auto_review', 'tag');
    setMemorySetting(db, '*', 'review_daily_limit', 2);
    setMemorySetting(db, '*', 'daily_llm_limit', 50);
    ['red lamp', 'green door', 'blue table', 'grey shelf'].forEach((x) => pending(`Keep the ${x} folder out of the published package files.`));
    const { runner, prompts } = fakeRunner(keep);
    const result = autoReviewPass(db, { accHome: '/tmp', now: NOW, runner, batchSize: 1 });
    expect(prompts).toHaveLength(2);
    expect(result.repos[0]).toMatchObject({ calls: 2, reviewed: 2, stop: 'review-limit' });
    expect(reviewCallsToday(db, 'kiro', NOW)).toBe(2);
    expect(hasAutoReviewWork(db, NOW)).toBe(false);
    expect(reviewUsage(db, NOW).find((u) => u.provider === 'kiro')).toEqual({ provider: 'kiro', used: 2, limit: 2 });
  });

  it('counts review calls only against the review limit', () => {
    setMemorySetting(db, '*', 'auto_review', 'tag');
    setMemorySetting(db, '*', 'review_daily_limit', 2);
    setMemorySetting(db, '*', 'daily_llm_limit', 50);
    // Three extraction calls today must not use up the review allowance.
    for (let i = 0; i < 3; i += 1) {
      db.$sqlite
        .prepare("INSERT INTO memory_extract_runs (session_id, method, status, tool, created_at) VALUES (?, 'llm', 'ok', 'kiro', ?)")
        .run(`s${i}`, new Date(NOW).toISOString());
    }
    expect(reviewCallsToday(db, 'kiro', NOW)).toBe(0);
    pending('Keep the red lamp folder out of the published package files.');
    expect(hasAutoReviewWork(db, NOW)).toBe(true);
  });

  it('stops when the shared daily limit is already reached', () => {
    setMemorySetting(db, '*', 'auto_review', 'tag');
    setMemorySetting(db, '*', 'review_daily_limit', 20);
    setMemorySetting(db, '*', 'daily_llm_limit', 3);
    const id = pending('Keep the red lamp folder out of the published package files.');
    for (let i = 0; i < 3; i += 1) {
      db.$sqlite
        .prepare("INSERT INTO memory_extract_runs (session_id, method, status, tool, created_at) VALUES (?, 'llm', 'ok', 'kiro', ?)")
        .run(`s${i}`, new Date(NOW).toISOString());
    }
    expect(hasAutoReviewWork(db, NOW)).toBe(false);
    const { runner, prompts } = fakeRunner(keep);
    const result = autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(prompts).toHaveLength(0);
    expect(result.repos[0]).toMatchObject({ calls: 0, stop: 'limit' });
    expect(getReviews(db, [id]).size).toBe(0);
  });

  it('follows the repo setting over the global one and uses only the chosen tool', () => {
    setMemorySetting(db, '*', 'auto_review', 'tag');
    setMemorySetting(db, 'repo-b', 'auto_review', 'off');
    setMemorySetting(db, 'repo-a', 'llm_provider', 'kiro');
    const a = pending('Keep the red lamp folder out of the published package files.', 'repo-a');
    const b = pending('Keep the green door folder out of the published package files.', 'repo-b');
    const { runner, commands } = fakeRunner(keep);
    const result = autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(result.repos.map((r) => r.workspace)).toEqual(['repo-a']);
    expect(getReviews(db, [a]).size).toBe(1);
    expect(getReviews(db, [b]).size).toBe(0);
    expect(commands.some((command) => /cursor/.test(command))).toBe(false);
  });

  it('writes no promotion rows', () => {
    setMemorySetting(db, '*', 'auto_review', 'apply');
    for (let i = 0; i < 3; i += 1) pending(`Keep the folder number ${i} out of the published package files, always.`);
    const before = count('memory_promotions');
    const { runner } = fakeRunner(keep);
    autoReviewPass(db, { accHome: '/tmp', now: NOW, runner });
    expect(count('memory_promotions')).toBe(before);
    expect(count('memory_promotions')).toBe(0);
  });
});
