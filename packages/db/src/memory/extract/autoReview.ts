import type { AccDatabase } from '../../client.js';
import { contentStateOf } from '../../sessions/content.js';
import { memorySettings, type AutoReviewMode } from '../settings.js';
import { approveMemory, getMemory, rejectMemory } from '../store.js';
import type { Provider } from './llm.js';
import { llmCallsToday, startOfLocalDay } from './pipeline.js';
import { applyReview, reviewBatch, reviewCandidates, reviewProvider, type ReviewOptions, type ReviewTag } from './review.js';

/*
 * Automatic review of the pending queue. The tick starts one detached pass (`acc memory review --auto`) when a repo asks for
 * it (`auto_review` is `tag` or `apply`), work is waiting and the review limit of the tool has room. A pass never promotes
 * anything to a rule or skill, and never deletes: a rejected memory is archived.
 *   tag    runs the review and stores the tags; every memory stays pending.
 *   apply  also acts on the tags with the same functions the dashboard uses: keep -> approve, reject -> archive,
 *          rewrite -> apply the proposed text, then approve, merge -> fold into its target.
 */

/** Review calls a tool has made since local midnight (`review` runs only; extraction and judge calls are not counted). */
export function reviewCallsToday(db: AccDatabase, provider: Provider, now: number = Date.now()): number {
  const row = db.$sqlite
    .prepare("SELECT COUNT(*) AS n FROM memory_extract_runs WHERE tool = ? AND method = 'review' AND status IN ('ok', 'error') AND created_at >= ?")
    .get(provider, new Date(startOfLocalDay(now)).toISOString()) as { n: number };
  return Number(row.n);
}

export interface ReviewUsage {
  provider: Provider;
  /** Review calls today. */
  used: number;
  /** Highest review limit set for any repo (or the global one), like `llmUsage`. */
  limit: number;
}

/** Review calls per tool today next to the limit, for Settings. */
export function reviewUsage(db: AccDatabase, now: number = Date.now()): ReviewUsage[] {
  const workspaces = (db.$sqlite.prepare('SELECT id FROM workspaces').all() as { id: string }[]).map((row) => row.id);
  const limit = Math.max(0, memorySettings(db, '*').reviewDailyLimit, ...workspaces.map((id) => memorySettings(db, id).reviewDailyLimit));
  return (['kiro', 'cursor'] as Provider[]).map((provider) => ({ provider, used: reviewCallsToday(db, provider, now), limit }));
}

/** A pending memory with a current review that `apply` mode can still act on. */
interface Applicable {
  id: string;
  tag: ReviewTag;
  appliedAt: string | null;
  workspace: string | null;
}

function applicable(db: AccDatabase, workspace?: string | null): Applicable[] {
  const rows = db.$sqlite
    .prepare(
      `SELECT m.id AS id, r.tag AS tag, r.applied_at AS appliedAt, m.origin_workspace AS workspace
         FROM memories m JOIN memory_llm_review r ON r.memory_id = m.id AND r.memory_version = m.version
        WHERE m.status = 'pending' AND m.conflict = 0 AND (r.applied_at IS NULL OR r.tag = 'rewrite')
        ORDER BY m.created_at, m.id`
    )
    .all() as unknown as Applicable[];
  return rows.filter((row) => {
    if (workspace !== undefined && row.workspace !== workspace) return false;
    const key = row.workspace;
    return !key || (memorySettings(db, key).enabled && contentStateOf(db, key) === 'on');
  });
}

export interface ApplyResult {
  approved: number;
  archived: number;
  rewritten: number;
  merged: number;
  /** Memories whose tag could not be applied (target gone, state changed). They stay pending for a person. */
  failed: number;
}

/** Act on the current tags of pending memories of one repo (`null`: global memories), with the existing store functions. */
export function applyReviews(db: AccDatabase, workspace: string | null): ApplyResult {
  const result: ApplyResult = { approved: 0, archived: 0, rewritten: 0, merged: 0, failed: 0 };
  for (const item of applicable(db, workspace)) {
    try {
      // An earlier merge of this pass may have changed the memory.
      if (getMemory(db, item.id)?.status !== 'pending') continue;
      if (item.tag === 'keep') {
        approveMemory(db, item.id, { by: 'llm' });
        result.approved += 1;
      } else if (item.tag === 'reject') {
        rejectMemory(db, item.id, { by: 'llm' });
        result.archived += 1;
      } else if (item.tag === 'rewrite') {
        if (!item.appliedAt) {
          applyReview(db, item.id);
          result.rewritten += 1;
        }
        approveMemory(db, item.id, { by: 'llm' });
        result.approved += 1;
      } else {
        applyReview(db, item.id);
        result.merged += 1;
      }
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

/** Repos (key `''` for global memories) with the mode and tool they would be reviewed with. */
function workspacesWithWork(db: AccDatabase, mode?: AutoReviewMode): Map<string, { workspace: string | null; reviews: boolean; applies: boolean }> {
  const out = new Map<string, { workspace: string | null; reviews: boolean; applies: boolean }>();
  const slot = (workspace: string | null) => {
    const key = workspace ?? '';
    let value = out.get(key);
    if (!value) out.set(key, (value = { workspace, reviews: false, applies: false }));
    return value;
  };
  for (const row of reviewCandidates(db)) slot(row.workspace).reviews = true;
  for (const row of applicable(db)) slot(row.workspace).applies = true;
  for (const [key, value] of out) {
    const own = memorySettings(db, value.workspace ?? '*').autoReview;
    if (own === 'off' || (mode && own !== mode)) out.delete(key);
    else if (own === 'tag') value.applies = false;
  }
  return out;
}

/** Why a pass stopped on a repo. */
export type AutoReviewStop = 'done' | 'review-limit' | 'limit' | 'unavailable' | 'error' | 'off' | 'no-tool';

export interface AutoReviewRepo {
  workspace: string | null;
  mode: AutoReviewMode;
  provider: Provider | null;
  calls: number;
  reviewed: number;
  stop: AutoReviewStop;
  error?: string;
  applied?: ApplyResult;
}

export interface AutoReviewResult {
  repos: AutoReviewRepo[];
}

export interface AutoReviewOptions {
  accHome: string;
  now?: number;
  runner?: ReviewOptions['runner'];
  availability?: ReviewOptions['availability'];
  batchSize?: number;
}

/**
 * Whether a pass has something to do now: a repo with the setting on, work waiting (pending memories without a review, or tags
 * `apply` can act on) and, for new reviews, room under both the review limit and the shared daily limit of its tool.
 * Reads the database only. Calls no CLI.
 */
export function hasAutoReviewWork(db: AccDatabase, now: number = Date.now()): boolean {
  for (const value of workspacesWithWork(db).values()) {
    if (value.applies) return true;
    if (!value.reviews) continue;
    const settings = memorySettings(db, value.workspace ?? '*');
    const provider = reviewProvider(db, value.workspace);
    if (!provider) continue;
    if (reviewCallsToday(db, provider, now) < settings.reviewDailyLimit && llmCallsToday(db, provider, now) < settings.dailyLlmLimit) return true;
  }
  return false;
}

/**
 * One automatic pass over every repo that asks for it. Each repo uses its own tool, mode and limits. The caller holds the review
 * lock. A pass stops on a repo when the review limit or the shared daily limit of its tool is reached.
 */
export function autoReviewPass(db: AccDatabase, options: AutoReviewOptions): AutoReviewResult {
  const now = options.now ?? Date.now();
  const startedAt = new Date(now).toISOString();
  const repos: AutoReviewRepo[] = [];
  for (const value of workspacesWithWork(db).values()) {
    const { workspace } = value;
    const settings = memorySettings(db, workspace ?? '*');
    const mode = settings.autoReview;
    const provider = reviewProvider(db, workspace);
    const repo: AutoReviewRepo = { workspace, mode, provider, calls: 0, reviewed: 0, stop: 'done' };
    repos.push(repo);
    if (!provider) {
      repo.stop = 'no-tool';
      continue;
    }
    const scope = workspace ? { workspace } : { globalOnly: true };
    while (value.reviews) {
      if (reviewCallsToday(db, provider, now) >= settings.reviewDailyLimit) {
        repo.stop = 'review-limit';
        break;
      }
      const batch = reviewBatch(db, {
        accHome: options.accHome,
        now,
        runner: options.runner,
        availability: options.availability,
        batchSize: options.batchSize,
        provider,
        startedAt,
        ...scope,
      });
      if (batch.status === 'ok') repo.calls += 1;
      repo.reviewed += batch.reviewed;
      if (batch.status !== 'ok' && batch.status !== 'done') {
        repo.stop = batch.status === 'limit' ? 'limit' : batch.status === 'unavailable' ? 'unavailable' : batch.status === 'off' ? 'off' : 'error';
        repo.error = batch.error;
        break;
      }
      // Nothing tagged: the answer was unusable and another call would repeat it.
      if (batch.status === 'done' || batch.remaining === 0 || batch.reviewed === 0) break;
    }
    if (mode === 'apply') repo.applied = applyReviews(db, workspace);
  }
  return { repos };
}
