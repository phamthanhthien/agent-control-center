import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  REVIEW_TAGS,
  ReviewError,
  applyReview,
  getReviews,
  listMemories,
  openDatabase,
  planReview,
  autoReviewPass,
  refreshMemoryInject,
  withReviewLock,
  resolveMemoryId,
  reviewAll,
  reviewBatch,
  type LlmReview,
  type MemoryRow,
  type Provider,
  type ReviewTag,
} from '@acc/db';
import { flagValues, type ParsedArgs } from '../args.js';
import { accHome } from '../commands/engine.js';

/*
 * `acc memory review` runs the LLM review of pending memories (same core as the dashboard button).
 * The LLM only tags; nothing is approved, rejected or edited until you do it (`acc memory approve|reject`, or `review apply`).
 */

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

function one(parsed: ParsedArgs, name: string): string | undefined {
  return flagValues(parsed, name)[0];
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function row(memory: MemoryRow, review: LlmReview): string {
  const extra =
    review.tag === 'merge' && review.targetId
      ? ` -> ${review.targetId.slice(0, 12)}`
      : review.tag === 'rewrite' && review.proposedText
        ? ` => ${clip(review.proposedText, 100)}`
        : '';
  return `${memory.id.slice(0, 12)}  ${review.tag.padEnd(7)} ${review.confidence.toFixed(2)}  ${clip(memory.text, 80)}\n${' '.repeat(14)}${clip(review.reason, 110)}${extra}`;
}

/** `acc memory review --auto`: one pass for the repos that asked for it. Quiet when another pass is running. */
function autoReview(db: ReturnType<typeof openDatabase>, json: boolean): string {
  const home = accHome();
  const outcome = withReviewLock(home, () => {
    const result = autoReviewPass(db, { accHome: home });
    if (result.repos.some((repo) => repo.applied)) refreshMemoryInject(db, home);
    return result;
  });
  if (!outcome) return '';
  if (json) return JSON.stringify(outcome, null, 2);
  return outcome.repos
    .map((repo) => {
      const applied = repo.applied
        ? `, applied ${repo.applied.approved} approved ${repo.applied.archived} archived ${repo.applied.merged} merged${repo.applied.failed ? ` ${repo.applied.failed} failed` : ''}`
        : '';
      return `${repo.workspace ?? 'global'}: ${repo.mode}, ${repo.reviewed} reviewed in ${repo.calls} call${repo.calls === 1 ? '' : 's'}${applied}; ${repo.stop}`;
    })
    .join('\n');
}

/** `acc memory review [--repo <id>] [--dry-run] [--again] [--tool kiro|cursor] [--json]` and `acc memory review apply <id>`. */
export async function reviewCommand(parsed: ParsedArgs): Promise<string> {
  const json = parsed.flags.json === true;
  if (!existsSync(dbFile())) throw new Error('No ACC database yet. Run `acc init`.');
  const db = openDatabase(dbFile());
  try {
    if (parsed.positional[1] === 'apply') {
      const target = parsed.positional[2];
      if (!target) throw new Error('Usage: acc memory review apply <id>');
      try {
        const memory = applyReview(db, resolveMemoryId(db, target));
        return `applied to ${memory.id.slice(0, 12)}: ${clip(memory.text, 100)}`;
      } catch (error) {
        if (error instanceof ReviewError) throw new Error(error.message);
        throw error;
      }
    }
    if (parsed.flags.auto === true) return autoReview(db, parsed.flags.json === true);
    const tool = one(parsed, 'tool');
    if (tool && tool !== 'kiro' && tool !== 'cursor') throw new Error('--tool must be kiro or cursor');
    const options = {
      accHome: accHome(),
      workspace: one(parsed, 'repo') ?? one(parsed, 'workspace'),
      again: parsed.flags.again === true,
      provider: tool as Provider | undefined,
    };
    const plan = planReview(db, options);
    if (parsed.flags['dry-run'] === true) {
      const preview = reviewBatch(db, { ...options, dryRun: true });
      if (json) return JSON.stringify({ plan, prompt: preview.prompt ?? null }, null, 2);
      return [
        `${plan.total} pending memories to review in ${plan.batches} call${plan.batches === 1 ? '' : 's'} (${plan.provider ?? 'no tool'}: ${plan.used}/${plan.limit} calls today)`,
        plan.blocked ? `blocked: ${plan.blocked}` : '',
        preview.prompt ? `\nFirst call, as it would be sent:\n${preview.prompt}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    if (plan.total === 0) return 'nothing to review: no pending memory without a current review';
    if (plan.blocked) throw new Error(plan.blocked);
    const before = new Date().toISOString();
    const result = reviewAll(db, { ...options, startedAt: before });
    const reviewed = listMemories(db, { status: 'pending', workspace: options.workspace, limit: 500 }).rows;
    const reviews = getReviews(
      db,
      reviewed.map((memory) => memory.id)
    );
    const fresh = reviewed.filter((memory) => (reviews.get(memory.id)?.reviewedAt ?? '') >= before);
    if (json) return JSON.stringify({ ...result, reviews: fresh.map((memory) => ({ id: memory.id, text: memory.text, ...reviews.get(memory.id) })) }, null, 2);
    const counts = REVIEW_TAGS.map((tag: ReviewTag) => `${result.tags[tag]} ${tag}`).join(', ');
    const state =
      result.status === 'done' || result.status === 'ok'
        ? ''
        : `\nstopped: ${result.status}${result.error ? ` (${result.error})` : ''}; ${result.remaining} pending memories are still unreviewed`;
    return [
      `reviewed ${result.reviewed} in ${result.batches} call${result.batches === 1 ? '' : 's'}: ${counts}${result.dropped ? `; ${result.dropped} answers dropped` : ''}`,
      ...fresh.map((memory) => row(memory, reviews.get(memory.id)!)),
    ]
      .join('\n')
      .concat(state);
  } finally {
    db.$sqlite.close();
  }
}
