import type { AccDatabase } from '../../client.js';
import { contentStateOf } from '../../sessions/content.js';
import { memorySettings } from '../settings.js';
import { editMemory, getMemory, mergeMemories } from '../store.js';
import { MEMORY_TEXT_MAX, type MemoryRow } from '../types.js';
import { UNASSIGNED_WORKSPACE } from '../../import/write.js';
import { ANSI, firstArray, runProvider, scrub, type Provider } from './llm.js';
import { availability, llmAllowed, llmCallsToday, makeContext, recordRun, type ExtractContext, type ExtractOptions, type LlmStatus } from './pipeline.js';

/*
 * LLM review of pending memories. The CLI of a tool reads a batch of pending memories (redacted) and tags each one:
 * keep, merge (into another memory), rewrite (with a proposed text) or reject (noise, transient, machine specific).
 * The LLM never changes the status of a memory. The tags are stored in `memory_llm_review` and a person approves,
 * rejects or applies them from To review (dashboard) or acts on them with the CLI.
 * PRIVACY: texts are scrubbed like the extraction excerpt; repos that keep no content never reach the LLM.
 */

export const REVIEW_TAGS = ['keep', 'merge', 'rewrite', 'reject'] as const;
export type ReviewTag = (typeof REVIEW_TAGS)[number];

/** Memories per LLM call (spec of the review flow: 20 to 30). */
export const REVIEW_BATCH = 25;
/** Active memories of the same repo shown as merge targets. */
const CONTEXT_MAX = 40;
const REASON_MAX = 200;
const TEXT_CLIP = 300;

export interface LlmReview {
  memoryId: string;
  tag: ReviewTag;
  reason: string;
  confidence: number;
  /** `merge`: the memory this one repeats. */
  targetId: string | null;
  /** `rewrite`: the sentence the LLM proposes instead. */
  proposedText: string | null;
  tool: string;
  /** Version of the memory when it was reviewed. A later edit makes the review stale. */
  memoryVersion: number;
  reviewedAt: string;
  appliedAt: string | null;
}

interface ReviewRaw {
  memory_id: string;
  tag: string;
  reason: string;
  confidence: number;
  target_id: string | null;
  proposed_text: string | null;
  tool: string;
  memory_version: number;
  reviewed_at: string;
  applied_at: string | null;
}

function toReview(row: ReviewRaw): LlmReview {
  return {
    memoryId: row.memory_id,
    tag: row.tag as ReviewTag,
    reason: row.reason,
    confidence: row.confidence,
    targetId: row.target_id,
    proposedText: row.proposed_text,
    tool: row.tool,
    memoryVersion: row.memory_version,
    reviewedAt: row.reviewed_at,
    appliedAt: row.applied_at,
  };
}

/** Reviews of the given memories (those not reviewed are absent). A review of an older version of a memory is left out. */
export function getReviews(db: AccDatabase, ids: string[]): Map<string, LlmReview> {
  const out = new Map<string, LlmReview>();
  for (let from = 0; from < ids.length; from += 200) {
    const chunk = ids.slice(from, from + 200);
    const rows = db.$sqlite
      .prepare(
        `SELECT r.* FROM memory_llm_review r JOIN memories m ON m.id = r.memory_id AND m.version = r.memory_version WHERE r.memory_id IN (${chunk.map(() => '?').join(', ')})`
      )
      .all(...chunk) as unknown as ReviewRaw[];
    for (const row of rows) out.set(row.memory_id, toReview(row));
  }
  return out;
}

/* ------------------------------------------------------------------ choosing what to review */

export interface ReviewScope {
  /** Only memories of this repo. */
  workspace?: string;
  /** Only memories that belong to no repo (global ones). Ignored when `workspace` is set. */
  globalOnly?: boolean;
  /** Review memories that already have a current review too. */
  again?: boolean;
  /** With `again`: only reviews made before this ISO time count as old, so one run never reviews a memory twice. */
  startedAt?: string;
}

interface Candidate {
  id: string;
  text: string;
  type: string;
  workspace: string | null;
}

/** Pending memories that wait for a review, oldest first. Unassigned ones, and ones in repos with memory or content off, are skipped. */
export function reviewCandidates(db: AccDatabase, scope: ReviewScope = {}): Candidate[] {
  const where = ["m.status = 'pending'", 'm.conflict = 0', '(m.origin_workspace IS NULL OR m.origin_workspace <> ?)'];
  const params: (string | number)[] = [UNASSIGNED_WORKSPACE];
  if (scope.workspace) {
    where.push('m.origin_workspace = ?');
    params.push(scope.workspace);
  } else if (scope.globalOnly) {
    where.push('m.origin_workspace IS NULL');
  }
  if (scope.again) {
    // Not reviewed since the run started (or never, or reviewed for an older text).
    const since = scope.startedAt ?? new Date().toISOString();
    where.push('(r.memory_id IS NULL OR r.memory_version <> m.version OR r.reviewed_at < ?)');
    params.push(since);
  } else {
    where.push('(r.memory_id IS NULL OR r.memory_version <> m.version)');
  }
  const rows = db.$sqlite
    .prepare(
      `SELECT m.id, m.text, m.type, m.origin_workspace AS workspace FROM memories m LEFT JOIN memory_llm_review r ON r.memory_id = m.id
        WHERE ${where.join(' AND ')} ORDER BY m.created_at, m.id`
    )
    .all(...params) as unknown as Candidate[];
  return rows.filter((row) => {
    const ws = row.workspace;
    if (!ws) return true;
    return memorySettings(db, ws).enabled && contentStateOf(db, ws) === 'on';
  });
}

/* ------------------------------------------------------------------ prompt and answer */

export interface ReviewItem {
  label: string;
  id: string;
  text: string;
  type: string;
}

export function reviewPrompt(repo: string, items: ReviewItem[], context: ReviewItem[]): string {
  const line = (item: ReviewItem) => `${item.label} [${item.type}] ${scrub(item.text).replace(/\s+/g, ' ').slice(0, TEXT_CLIP)}`;
  return [
    'You review pending memories of a coding-agent memory store before a person approves them. Do not use any tools. Do not explain.',
    `Repo: ${repo}.`,
    'Tag every memory labelled M<n> with exactly one tag:',
    '- "keep": lasting knowledge that will help a later session (a decision with its reason, a convention, a real bug fix, a fact about the system).',
    '- "merge": says the same as another memory. Give "target": the label of that other memory (M<n> from this list or A<n> from the existing list).',
    '- "rewrite": worth keeping but badly written (vague, too long, session status, "it/this" without referent). Give "text": one self-contained sentence, max 300 characters.',
    '- "reject": noise, a one-off task status, transient, tied to one machine (absolute paths, temp files), a guess, or not useful later.',
    'Reply with ONLY a JSON array, one object per memory, no markdown fence:',
    '[{"id": "M1", "tag": "keep", "reason": "one short line", "confidence": 0.8, "target": "A2", "text": "only for rewrite"}]',
    '"reason" is required, at most 120 characters. "target" only for merge. "text" only for rewrite.',
    '',
    '--- PENDING MEMORIES ---',
    ...items.map(line),
    context.length > 0 ? '--- EXISTING MEMORIES (merge targets) ---' : '',
    ...context.map(line),
    '--- END ---',
  ]
    .filter((row, index, all) => row !== '' || all[index - 1] !== '')
    .join('\n');
}

export interface ParsedReview {
  id: string;
  tag: ReviewTag;
  reason: string;
  confidence: number;
  target: string | null;
  text: string | null;
}

export interface ReviewParse {
  items: ParsedReview[];
  /** Entries that failed the schema (unknown label, tag without its field, ...). */
  dropped: number;
  error?: string;
}

/** Lenient parse of the answer. `labels` are the labels of the pending items, `known` every label a target may name. */
export function parseReviews(stdout: string, labels: Set<string>, known: Set<string>): ReviewParse {
  const cleaned = stdout.replace(ANSI, '').replace(/```(?:json)?/gi, '');
  const chunk = firstArray(cleaned);
  if (!chunk) return { items: [], dropped: 0, error: 'no JSON array in the answer' };
  let value: unknown;
  try {
    value = JSON.parse(chunk);
  } catch {
    try {
      value = JSON.parse(chunk.replace(/,\s*([\]}])/g, '$1'));
    } catch (error) {
      return { items: [], dropped: 0, error: `answer is not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  if (!Array.isArray(value)) return { items: [], dropped: 0, error: 'answer is not a JSON array' };
  const items: ParsedReview[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const raw of value) {
    const entry = raw as Record<string, unknown> | null;
    const id = typeof entry?.id === 'string' ? entry.id.trim().toUpperCase() : '';
    const tag = typeof entry?.tag === 'string' ? (entry.tag.trim().toLowerCase() as ReviewTag) : ('' as ReviewTag);
    const reason = typeof entry?.reason === 'string' ? entry.reason.replace(/\s+/g, ' ').trim().slice(0, REASON_MAX) : '';
    if (!entry || !labels.has(id) || seen.has(id) || !REVIEW_TAGS.includes(tag) || !reason) {
      dropped += 1;
      continue;
    }
    const target = typeof entry.target === 'string' ? entry.target.trim().toUpperCase() : null;
    const text = typeof entry.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim() : null;
    if (tag === 'merge' && (!target || !known.has(target) || target === id)) {
      dropped += 1;
      continue;
    }
    if (tag === 'rewrite' && (!text || text.length > MEMORY_TEXT_MAX)) {
      dropped += 1;
      continue;
    }
    const confidence = typeof entry.confidence === 'number' && Number.isFinite(entry.confidence) ? Math.min(Math.max(entry.confidence, 0), 1) : 0.5;
    seen.add(id);
    items.push({ id, tag, reason, confidence, target: tag === 'merge' ? target : null, text: tag === 'rewrite' ? text : null });
  }
  return { items, dropped };
}

/* ------------------------------------------------------------------ running */

export interface ReviewPlan {
  /** Pending memories waiting for a review (after the filters). */
  total: number;
  batches: number;
  provider: Provider | null;
  /** LLM calls made today by the provider, and its daily limit. */
  used: number;
  limit: number;
  /** Calls left today. */
  remaining: number;
  /** Why no call can be made now, when none can. */
  blocked?: string;
}

export interface ReviewOptions extends ReviewScope {
  accHome: string;
  now?: number;
  runner?: ExtractOptions['runner'];
  availability?: ExtractOptions['availability'];
  /** Memories per call. */
  batchSize?: number;
  /** Force the tool. */
  provider?: Provider;
  /** Calls this invocation may still make on top of the daily limit. */
  maxCalls?: number;
}

/** Tool for a repo: its forced choice, else the tool of its latest session, else Kiro. */
export function reviewProvider(db: AccDatabase, workspace: string | null, forced?: Provider): Provider | null {
  if (forced) return forced;
  const setting = workspace ? memorySettings(db, workspace).llmProvider : memorySettings(db, '*').llmProvider;
  if (setting === 'off') return null;
  if (setting === 'kiro' || setting === 'cursor') return setting;
  if (workspace) {
    const row = db.$sqlite
      .prepare("SELECT target_id AS t FROM agent_sessions WHERE workspace_id = ? AND target_id IN ('kiro', 'cursor') ORDER BY last_event_at DESC LIMIT 1")
      .get(workspace) as { t: string } | undefined;
    if (row) return row.t as Provider;
  }
  return 'kiro';
}

function dailyLimit(db: AccDatabase, workspace: string | null): number {
  return memorySettings(db, workspace ?? '*').dailyLlmLimit;
}

function ctxOf(options: ReviewOptions): ExtractContext {
  return makeContext({
    accHome: options.accHome,
    now: options.now,
    runner: options.runner,
    trigger: 'manual',
    availability: options.availability,
    llm: 'auto',
  });
}

/** What a review would do now: how many memories, how many calls, and the quota left. Writes nothing and calls no LLM, except the login check. */
export function planReview(db: AccDatabase, options: ReviewOptions): ReviewPlan {
  const ctx = ctxOf(options);
  const size = options.batchSize ?? REVIEW_BATCH;
  const candidates = reviewCandidates(db, options);
  const groups = groupByWorkspace(candidates);
  let batches = 0;
  for (const rows of groups.values()) batches += Math.ceil(rows.length / size);
  const first = [...groups.keys()][0] ?? options.workspace ?? null;
  const provider = reviewProvider(db, first, options.provider);
  const limit = dailyLimit(db, first);
  const used = provider ? llmCallsToday(db, provider, ctx.now) : 0;
  const plan: ReviewPlan = { total: candidates.length, batches, provider, used, limit, remaining: Math.max(0, limit - used) };
  if (!provider) plan.blocked = 'LLM is off for this repo';
  else if (candidates.length > 0) {
    const found = availability(ctx, provider);
    if (!found.ready) plan.blocked = found.reason ?? `${provider} is not available`;
    else if (plan.remaining === 0) plan.blocked = `daily limit of ${limit} calls reached for ${provider}`;
  }
  return plan;
}

function groupByWorkspace(rows: Candidate[]): Map<string, Candidate[]> {
  const out = new Map<string, Candidate[]>();
  for (const row of rows) {
    const key = row.workspace ?? '';
    const list = out.get(key) ?? [];
    list.push(row);
    out.set(key, list);
  }
  return out;
}

export interface ReviewBatchResult {
  status: LlmStatus | 'done';
  provider: Provider | null;
  /** Memories tagged by this call. */
  reviewed: number;
  /** Answers that failed the schema; those memories stay unreviewed. */
  dropped: number;
  tags: Record<ReviewTag, number>;
  /** Pending memories still waiting after this call. */
  remaining: number;
  error?: string;
  /** Texts sent, for `--dry-run`. */
  prompt?: string;
}

const EMPTY_TAGS = (): Record<ReviewTag, number> => ({ keep: 0, merge: 0, rewrite: 0, reject: 0 });

function contextFor(db: AccDatabase, workspace: string | null, exclude: Set<string>): ReviewItem[] {
  const rows = db.$sqlite
    .prepare(
      `SELECT id, text, type FROM memories WHERE status = 'active' AND (origin_workspace IS ? OR scope = 'global') ORDER BY pinned DESC, count DESC, updated_at DESC LIMIT ?`
    )
    .all(workspace, CONTEXT_MAX + exclude.size) as unknown as { id: string; text: string; type: string }[];
  return rows
    .filter((row) => !exclude.has(row.id))
    .slice(0, CONTEXT_MAX)
    .map((row, index) => ({ label: `A${index + 1}`, id: row.id, text: row.text, type: row.type }));
}

/**
 * One LLM call: tags up to `batchSize` pending memories of one repo and stores the tags. Call again until `remaining` is 0
 * (or the status says why not). With `dryRun` nothing is called or stored: the result carries the prompt that would be sent.
 */
export function reviewBatch(db: AccDatabase, options: ReviewOptions & { dryRun?: boolean }): ReviewBatchResult {
  const ctx = ctxOf(options);
  const size = options.batchSize ?? REVIEW_BATCH;
  const candidates = reviewCandidates(db, options);
  const result: ReviewBatchResult = { status: 'done', provider: null, reviewed: 0, dropped: 0, tags: EMPTY_TAGS(), remaining: candidates.length };
  if (candidates.length === 0) return result;
  const workspace = candidates[0]!.workspace;
  const batch = candidates.filter((row) => row.workspace === workspace).slice(0, size);
  const provider = reviewProvider(db, workspace, options.provider);
  result.provider = provider;
  if (!provider) return { ...result, status: 'off' };
  const items: ReviewItem[] = batch.map((row, index) => ({ label: `M${index + 1}`, id: row.id, text: row.text, type: row.type }));
  const context = contextFor(db, workspace, new Set(batch.map((row) => row.id)));
  const prompt = reviewPrompt(workspace ?? 'global', items, context);
  if (options.dryRun) return { ...result, status: 'ok', prompt };
  if (options.maxCalls !== undefined && (ctx.used[provider] ?? 0) >= options.maxCalls) return { ...result, status: 'capped' };
  const allowed = llmAllowed(db, ctx, provider, workspace ?? '*');
  if (!allowed.ok) return { ...result, status: allowed.status, error: allowed.error };
  ctx.used[provider] = (ctx.used[provider] ?? 0) + 1;
  const outcome = runProvider(provider, prompt, ctx.runner);
  const labels = new Set(items.map((item) => item.label));
  const known = new Set([...labels, ...context.map((item) => item.label)]);
  const parsed = outcome.ok ? parseReviews(outcome.stdout, labels, known) : { items: [], dropped: 0, error: outcome.error };
  const run = {
    sessionId: `review:${workspace ?? 'global'}`,
    workspaceId: workspace ?? '',
    trigger: ctx.trigger,
    now: ctx.now,
    method: 'review',
    tool: provider,
  } as const;
  if (!outcome.ok || parsed.error) {
    const error = outcome.error ?? parsed.error ?? 'unknown error';
    recordRun(db, { ...run, status: 'error', error, inputBytes: Buffer.byteLength(prompt, 'utf8'), durationMs: outcome.durationMs });
    return { ...result, status: 'error', error };
  }
  const byLabel = new Map([...items, ...context].map((item) => [item.label, item]));
  const stamp = new Date(ctx.now).toISOString();
  const save = db.$sqlite.prepare(
    `INSERT INTO memory_llm_review (memory_id, tag, reason, confidence, target_id, proposed_text, tool, memory_version, reviewed_at, applied_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(memory_id) DO UPDATE SET tag = excluded.tag, reason = excluded.reason, confidence = excluded.confidence, target_id = excluded.target_id,
       proposed_text = excluded.proposed_text, tool = excluded.tool, memory_version = excluded.memory_version, reviewed_at = excluded.reviewed_at, applied_at = NULL`
  );
  for (const entry of parsed.items) {
    const item = byLabel.get(entry.id)!;
    const memory = getMemory(db, item.id);
    if (!memory) continue;
    const target = entry.target ? (byLabel.get(entry.target)?.id ?? null) : null;
    save.run(item.id, entry.tag, entry.reason, entry.confidence, target, entry.text, provider, memory.version, stamp);
    result.tags[entry.tag] += 1;
    result.reviewed += 1;
  }
  result.dropped = parsed.dropped;
  recordRun(db, {
    ...run,
    status: 'ok',
    items: result.reviewed,
    inputBytes: Buffer.byteLength(prompt, 'utf8'),
    durationMs: outcome.durationMs,
    error: parsed.dropped ? `${parsed.dropped} answer(s) failed the schema and were dropped` : null,
  });
  result.status = 'ok';
  // A call that tagged nothing must not make the caller loop for ever.
  result.remaining = reviewCandidates(db, { ...options, startedAt: options.startedAt ?? stamp }).length;
  return result;
}

export interface ReviewRunResult {
  batches: number;
  reviewed: number;
  dropped: number;
  tags: Record<ReviewTag, number>;
  remaining: number;
  status: ReviewBatchResult['status'];
  error?: string;
}

/** Review every waiting memory, one call per batch, until none is left, a call fails, or the daily limit stops it. */
export function reviewAll(db: AccDatabase, options: ReviewOptions & { onBatch?: (result: ReviewBatchResult) => void }): ReviewRunResult {
  const startedAt = options.startedAt ?? new Date(options.now ?? Date.now()).toISOString();
  const total: ReviewRunResult = { batches: 0, reviewed: 0, dropped: 0, tags: EMPTY_TAGS(), remaining: 0, status: 'done' };
  for (;;) {
    const result = reviewBatch(db, { ...options, startedAt });
    options.onBatch?.(result);
    total.remaining = result.remaining;
    total.status = result.status;
    total.error = result.error;
    if (result.status !== 'ok') break;
    total.batches += 1;
    total.reviewed += result.reviewed;
    total.dropped += result.dropped;
    for (const tag of REVIEW_TAGS) total.tags[tag] += result.tags[tag];
    // Nothing was tagged: the answer was unusable, so another call would repeat it.
    if (result.reviewed === 0 || result.remaining === 0) {
      if (result.remaining === 0) total.status = 'done';
      break;
    }
  }
  return total;
}

/* ------------------------------------------------------------------ applying a tag */

export class ReviewError extends Error {}

/**
 * Apply the proposal of a `rewrite` or `merge` review: the memory gets the proposed text, or is folded into its target.
 * The status is not touched: a rewritten memory stays pending until a person approves it.
 */
export function applyReview(db: AccDatabase, memoryId: string): MemoryRow {
  const review = getReviews(db, [memoryId]).get(memoryId);
  if (!review) throw new ReviewError('This memory has no current review.');
  if (review.appliedAt) throw new ReviewError('This review was applied already.');
  const stamp = new Date().toISOString();
  let result: MemoryRow;
  if (review.tag === 'rewrite' && review.proposedText) {
    result = editMemory(db, memoryId, { text: review.proposedText }, { by: 'llm', reason: `LLM review: ${review.reason}` });
  } else if (review.tag === 'merge' && review.targetId) {
    const target = getMemory(db, review.targetId);
    if (!target || (target.status !== 'active' && target.status !== 'pending')) throw new ReviewError('The memory to merge into is gone or archived.');
    result = mergeMemories(db, review.targetId, memoryId, { by: 'llm', reason: `LLM review: ${review.reason}` });
  } else {
    throw new ReviewError('Only a rewrite or a merge can be applied.');
  }
  // A rewrite bumps the version, so the stored review is for the old text: keep it, marked applied, against the new version.
  db.$sqlite
    .prepare('UPDATE memory_llm_review SET applied_at = ?, memory_version = (SELECT version FROM memories WHERE id = ?) WHERE memory_id = ?')
    .run(stamp, memoryId, memoryId);
  return result;
}
