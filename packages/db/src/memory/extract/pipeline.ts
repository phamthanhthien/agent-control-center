import { existsSync } from 'node:fs';
import { buildProfile, scanRepo, type ProjectProfileAuto } from '@acc/core';
import type { AccDatabase } from '../../client.js';
import { INTERRUPT_AFTER_MS } from '../../sessions/handoff.js';
import { getProjectProfile } from '../graph.js';
import { memorySettings } from '../settings.js';
import { addMemory, editMemory, getMemory } from '../store.js';
import type { MemoryMethod } from '../types.js';
import { settlePair, scanNewMemory, type AmbiguousPair, type Verdict } from './conflicts.js';
import {
  LLM_CONFIDENCE_CAP,
  buildExcerpt,
  buildPrompt,
  defaultRunner,
  parseItems,
  providerAvailable,
  runProvider,
  type Availability,
  type Provider,
  type Runner,
} from './llm.js';
import { addCorrection } from '../../corrections/store.js';
import { detectCorrections, detectExplicit, detectFixes, factsFromProfile, type Candidate, type CorrectionCandidate } from './rules.js';
import { UNASSIGNED_WORKSPACE } from '../../import/write.js';
import { extractCursor, getSessionInfo, loadSlice, type SessionInfo, type SessionSlice } from './slice.js';

/*
 * Extraction runs. One run looks at the part of a session after the cursor of the last run, in two
 * tiers with a cursor each: the rule tier (always) and the LLM tier (when the tool's CLI is there, logged in and under its
 * daily limit). Memories are stored with the status the type and the evidence allow (spec §5.1).
 */

export const MIN_TURNS = 3;
/** A running session is read again after this much new data (spec §4.2, "~1 hour"). */
export const HOURLY_MS = 60 * 60_000;
/** A failed or unavailable LLM call is not repeated for the same session before this. */
export const LLM_BACKOFF_MS = 30 * 60_000;
export const JUDGE_BATCH = 6;

export type Trigger = 'end' | 'hourly' | 'manual' | 'backfill';

export interface ExtractOptions {
  accHome: string;
  now?: number;
  runner?: Runner;
  trigger?: Trigger;
  /** `off` runs the rule tier only. */
  llm?: 'auto' | 'off';
  /** Calls each provider may still make in this invocation, on top of the daily limit. Absent means no extra cap. */
  llmCaps?: Partial<Record<Provider, number>>;
  /** Replaces the install and login check (tests). */
  availability?: (provider: Provider) => Availability;
}

export interface RuleResult {
  created: number;
  merged: number;
  /** Memories that wait for review. */
  pending: number;
}

export type LlmStatus = 'ok' | 'error' | 'unavailable' | 'limit' | 'off' | 'none' | 'backoff' | 'capped';

export interface LlmResult {
  status: LlmStatus;
  provider?: Provider;
  created: number;
  merged: number;
  error?: string;
}

export interface SessionRun {
  sessionId: string;
  workspaceId: string;
  skipped?: string;
  rule: RuleResult | null;
  llm: LlmResult | null;
}

/** Everything one invocation shares: the CLI runner, the install check (cached) and the calls made so far. */
export interface ExtractContext {
  accHome: string;
  now: number;
  runner: Runner;
  trigger: Trigger;
  llmEnabled: boolean;
  caps: Partial<Record<Provider, number>>;
  used: Record<string, number>;
  available: Map<Provider, Availability>;
  check: (provider: Provider) => Availability;
}

export function makeContext(options: ExtractOptions): ExtractContext {
  const runner = options.runner ?? defaultRunner;
  return {
    accHome: options.accHome,
    now: options.now ?? Date.now(),
    runner,
    trigger: options.trigger ?? 'manual',
    llmEnabled: options.llm !== 'off',
    caps: options.llmCaps ?? {},
    used: {},
    available: new Map(),
    check: options.availability ?? ((provider) => providerAvailable(provider, runner)),
  };
}

export function availability(ctx: ExtractContext, provider: Provider): Availability {
  let known = ctx.available.get(provider);
  if (!known) {
    known = ctx.check(provider);
    ctx.available.set(provider, known);
  }
  return known;
}

/* ------------------------------------------------------------------ run log */

export interface RunRecord {
  sessionId: string;
  method: 'rule' | 'llm' | 'judge' | 'review' | 'handoff';
  status: 'ok' | 'error' | 'unavailable' | 'skipped';
  lastEventId?: string | null;
  error?: string | null;
  tool?: Provider | null;
  workspaceId: string;
  items?: number;
  inputBytes?: number;
  durationMs?: number;
  trigger: Trigger;
  now: number;
}

export function recordRun(db: AccDatabase, run: RunRecord): void {
  db.$sqlite
    .prepare(
      `INSERT INTO memory_extract_runs (session_id, last_event_id, method, status, error, created_at, tool, workspace_id, items, input_bytes, duration_ms, trigger)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      run.sessionId,
      run.lastEventId ?? null,
      run.method,
      run.status,
      run.error ?? null,
      new Date(run.now).toISOString(),
      run.tool ?? null,
      run.workspaceId,
      run.items ?? null,
      run.inputBytes ?? null,
      run.durationMs ?? null,
      run.trigger
    );
}

export function startOfLocalDay(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** LLM calls a provider has made since local midnight. Calls that never reached the CLI do not count. */
export function llmCallsToday(db: AccDatabase, provider: Provider, now: number = Date.now()): number {
  const row = db.$sqlite
    .prepare(
      "SELECT COUNT(*) AS n FROM memory_extract_runs WHERE tool = ? AND method IN ('llm', 'judge', 'review', 'handoff') AND status IN ('ok', 'error') AND created_at >= ?"
    )
    .get(provider, new Date(startOfLocalDay(now)).toISOString()) as { n: number };
  return Number(row.n);
}

export interface LlmUsage {
  provider: Provider;
  used: number;
  limit: number;
}

/** Calls made today against the limit, per provider (the largest limit set for any repo is the one shown). */
export function llmUsage(db: AccDatabase, now: number = Date.now()): LlmUsage[] {
  const workspaces = (db.$sqlite.prepare('SELECT id FROM workspaces').all() as { id: string }[]).map((row) => row.id);
  const limit = Math.max(1, ...workspaces.map((id) => memorySettings(db, id).dailyLlmLimit), memorySettings(db, '*').dailyLlmLimit);
  return (['kiro', 'cursor'] as Provider[]).map((provider) => ({ provider, used: llmCallsToday(db, provider, now), limit }));
}

/** Provider for a session: the repo's override, else the tool of the session. Null when none applies. */
export function providerFor(db: AccDatabase, session: Pick<SessionInfo, 'targetId' | 'workspaceId'>): Provider | null {
  const forced = memorySettings(db, session.workspaceId).llmProvider;
  if (forced === 'off') return null;
  if (forced === 'kiro' || forced === 'cursor') return forced;
  if (session.targetId === 'kiro') return 'kiro';
  if (session.targetId === 'cursor') return 'cursor';
  return null;
}

function recentFailure(db: AccDatabase, sessionId: string, now: number): boolean {
  const row = db.$sqlite
    .prepare("SELECT status, created_at FROM memory_extract_runs WHERE session_id = ? AND method = 'llm' ORDER BY id DESC LIMIT 1")
    .get(sessionId) as { status: string; created_at: string } | undefined;
  return Boolean(row && (row.status === 'error' || row.status === 'unavailable') && now - Date.parse(row.created_at) < LLM_BACKOFF_MS);
}

/* ------------------------------------------------------------------ storing candidates */

interface StoreResult {
  created: number;
  merged: number;
  pending: number;
  ambiguous: AmbiguousPair[];
}

/**
 * Store candidates. What may skip the queue (spec §5.1): a fix with a pass/fail pair, a fact read from code, something a
 * person or an agent said outright. An LLM guess waits as pending, and becomes active when a second session meets it again.
 */
export function storeCandidates(db: AccDatabase, candidates: Candidate[], now: number): StoreResult {
  const result: StoreResult = { created: 0, merged: 0, pending: 0, ambiguous: [] };
  for (const candidate of candidates) {
    const status = candidate.evidence === 'none' ? 'pending' : 'active';
    try {
      const added = addMemory(db, {
        text: candidate.text,
        type: candidate.type,
        scope: candidate.scope,
        workspace: candidate.workspace,
        method: candidate.method,
        status,
        confidence: candidate.method === 'llm' ? Math.min(candidate.confidence ?? 0.6, LLM_CONFIDENCE_CAP) : candidate.confidence,
        source: candidate.source,
        entities: candidate.entities,
        truncate: true,
        now,
      });
      if (added.action === 'merged') {
        result.merged += 1;
        continue;
      }
      result.created += 1;
      // A fix with a pass/fail pair and a fact read from code share wording by nature; comparing them only adds noise.
      if (candidate.evidence !== 'fix' && candidate.evidence !== 'code') result.ambiguous.push(...scanNewMemory(db, added.memory.id, now).ambiguous);
      const after = getMemory(db, added.memory.id);
      if (after?.status === 'pending') result.pending += 1;
    } catch {
      // A text that fails validation (too short, empty after redaction) is dropped, not fatal.
    }
  }
  return result;
}

/** A correction the agent already recorded this long around the person's prompt is the same correction. */
export const CORRECTION_DUPLICATE_WINDOW_MS = 10 * 60_000;

/**
 * Store the corrections found in prompts (method `detected`). When the agent recorded one itself (`record_correction`, by tool
 * or after the `correct` prompt) within ten minutes after the prompt in the same session, the prompt is that correction and
 * is not stored a second time. Returns how many were stored.
 */
export function storeDetectedCorrections(db: AccDatabase, candidates: CorrectionCandidate[]): number {
  const near = db.$sqlite.prepare(
    "SELECT 1 FROM rule_corrections WHERE session_id = ? AND method IN ('tool', 'prompt') AND created_at >= ? AND created_at <= ? LIMIT 1"
  );
  let stored = 0;
  for (const candidate of candidates) {
    const from = new Date(candidate.ts - 60_000).toISOString();
    const to = new Date(candidate.ts + CORRECTION_DUPLICATE_WINDOW_MS).toISOString();
    if (near.get(candidate.sessionId, from, to)) continue;
    try {
      addCorrection(db, {
        workspaceId: candidate.workspace,
        sessionId: candidate.sessionId,
        wrong: candidate.wrong,
        right: candidate.right,
        method: 'detected',
        now: candidate.ts,
      });
      stored += 1;
    } catch {
      // A text that is empty once cleaned is dropped, not fatal.
    }
  }
  return stored;
}

function profileOf(db: AccDatabase, workspaceId: string): ProjectProfileAuto | null {
  const stored = getProjectProfile(db, workspaceId);
  if (stored) return stored.auto;
  const row = db.$sqlite.prepare('SELECT path FROM workspaces WHERE id = ?').get(workspaceId) as { path: string } | undefined;
  if (!row || !existsSync(row.path)) return null;
  try {
    return buildProfile(scanRepo(row.path));
  } catch {
    return null;
  }
}

/**
 * Facts read from the repo's code and config. A fact with a known prefix (`Commands of x:`) is edited in place when the repo
 * changes, so there is one fact per aspect, not one per scan.
 */
export function storeFacts(db: AccDatabase, workspaceId: string, now: number): { created: number; updated: number } {
  const profile = profileOf(db, workspaceId);
  const out = { created: 0, updated: 0 };
  if (!profile) return out;
  for (const fact of factsFromProfile(profile)) {
    const known = db.$sqlite
      .prepare(
        "SELECT id, text FROM memories WHERE origin_workspace = ? AND origin_method = 'auto-rule' AND type = 'fact' AND status IN ('active', 'pending') AND text LIKE ? ESCAPE '\\'"
      )
      .get(workspaceId, `${fact.prefix.replace(/[\\%_]/g, '\\$&')}%`) as { id: string; text: string } | undefined;
    if (known) {
      if (known.text === fact.text) continue;
      editMemory(db, known.id, { text: fact.text }, { by: 'rule', reason: 'the repo changed', now });
      out.updated += 1;
      continue;
    }
    const added = addMemory(db, {
      text: fact.text,
      type: 'fact',
      scope: 'repo',
      workspace: workspaceId,
      method: 'auto-rule',
      status: 'active',
      confidence: 0.9,
      now,
    });
    if (added.action === 'created') out.created += 1;
  }
  return out;
}

/* ------------------------------------------------------------------ judge */

function judgePrompt(pairs: AmbiguousPair[]): string {
  return [
    'You compare pairs of memories from a coding-agent memory store. Do not use any tools. Do not explain.',
    'For each pair say how NEW relates to OLD:',
    '- "duplicate": says the same thing',
    '- "supplement": adds a different fact that is compatible with OLD',
    '- "replace": contradicts OLD or makes it outdated',
    '- "unrelated": about something else',
    'Reply with ONLY a JSON array, one object per pair: [{"pair": 1, "verdict": "duplicate"}]',
    '',
    ...pairs.map((pair, index) => `Pair ${index + 1}\nOLD: ${pair.oldText}\nNEW: ${pair.newText}`),
  ].join('\n');
}

const VERDICTS: Verdict[] = ['duplicate', 'supplement', 'replace', 'unrelated'];

export function parseVerdicts(stdout: string, count: number): (Verdict | null)[] {
  const out: (Verdict | null)[] = Array.from({ length: count }, () => null);
  const start = stdout.indexOf('[');
  const end = stdout.lastIndexOf(']');
  if (start < 0 || end <= start) return out;
  try {
    const value = JSON.parse(stdout.slice(start, end + 1).replace(/,\s*([\]}])/g, '$1')) as unknown;
    if (!Array.isArray(value)) return out;
    for (const entry of value) {
      const item = entry as { pair?: unknown; verdict?: unknown };
      const index = typeof item.pair === 'number' ? item.pair - 1 : -1;
      if (index >= 0 && index < count && VERDICTS.includes(item.verdict as Verdict)) out[index] = item.verdict as Verdict;
    }
  } catch {
    // No usable answer: the pairs go to the review queue.
  }
  return out;
}

/** Whether another LLM call is allowed for this provider now: limit of the day, cap of this invocation, install and login. */
export function llmAllowed(
  db: AccDatabase,
  ctx: ExtractContext,
  provider: Provider,
  workspaceId: string
): { ok: true } | { ok: false; status: LlmStatus; error?: string } {
  if (!ctx.llmEnabled) return { ok: false, status: 'off' };
  const cap = ctx.caps[provider];
  if (cap !== undefined && (ctx.used[provider] ?? 0) >= cap) return { ok: false, status: 'capped' };
  if (llmCallsToday(db, provider, ctx.now) >= memorySettings(db, workspaceId).dailyLlmLimit) return { ok: false, status: 'limit' };
  const found = availability(ctx, provider);
  if (!found.ready) return { ok: false, status: 'unavailable', error: found.reason };
  return { ok: true };
}

/**
 * Ask the CLI how pairs relate. With no CLI, no answer or an exhausted limit, the pairs wait in the "needs review" queue:
 * ACC does not guess (spec §4.4).
 */
export function judgePairs(
  db: AccDatabase,
  ctx: ExtractContext,
  pairs: AmbiguousPair[],
  where: { sessionId: string; workspaceId: string; provider: Provider | null }
): number {
  if (pairs.length === 0) return 0;
  let settled = 0;
  for (let from = 0; from < pairs.length; from += JUDGE_BATCH) {
    const batch = pairs.slice(from, from + JUDGE_BATCH);
    const allowed = where.provider ? llmAllowed(db, ctx, where.provider, where.workspaceId) : ({ ok: false, status: 'none' } as const);
    if (!allowed.ok || !where.provider) {
      for (const pair of batch) settlePair(db, pair, null, ctx.now);
      continue;
    }
    ctx.used[where.provider] = (ctx.used[where.provider] ?? 0) + 1;
    const outcome = runProvider(where.provider, judgePrompt(batch), ctx.runner);
    const verdicts = outcome.ok ? parseVerdicts(outcome.stdout, batch.length) : batch.map(() => null);
    recordRun(db, {
      sessionId: where.sessionId,
      method: 'judge',
      status: outcome.ok ? 'ok' : 'error',
      error: outcome.error ?? null,
      tool: where.provider,
      workspaceId: where.workspaceId,
      items: verdicts.filter(Boolean).length,
      durationMs: outcome.durationMs,
      trigger: ctx.trigger,
      now: ctx.now,
    });
    batch.forEach((pair, index) => {
      settlePair(db, pair, verdicts[index] ?? null, ctx.now);
      if (verdicts[index]) settled += 1;
    });
  }
  return settled;
}

/** Pairs left in the review queue while no LLM was there: ask now if one is. Returns how many got an answer. */
export function retryReviewPairs(db: AccDatabase, ctx: ExtractContext, limit = JUDGE_BATCH): number {
  const rows = db.$sqlite
    .prepare(
      `SELECT c.new_id, c.old_id, n.text AS new_text, o.text AS old_text, n.origin_workspace AS ws
         FROM memory_conflicts c JOIN memories n ON n.id = c.new_id JOIN memories o ON o.id = c.old_id
        WHERE c.status = 'open' AND c.kind = 'review' AND n.status IN ('active', 'pending') AND o.status IN ('active', 'pending')
        ORDER BY c.id DESC LIMIT ?`
    )
    .all(limit) as { new_id: string; old_id: string; new_text: string; old_text: string; ws: string | null }[];
  if (rows.length === 0) return 0;
  const workspace = rows[0]?.ws ?? '';
  const latest = db.$sqlite
    .prepare(
      "SELECT id, target_id AS targetId, workspace_id AS workspaceId FROM agent_sessions WHERE workspace_id = ? AND COALESCE(source, '') <> 'import' ORDER BY last_event_at DESC LIMIT 1"
    )
    .get(workspace) as { id: string; targetId: string; workspaceId: string } | undefined;
  if (!latest) return 0;
  const provider = providerFor(db, latest);
  if (!provider || !llmAllowed(db, ctx, provider, latest.workspaceId).ok) return 0;
  const pairs: AmbiguousPair[] = rows.map((row) => ({ newId: row.new_id, oldId: row.old_id, newText: row.new_text, oldText: row.old_text }));
  // The open rows are replaced by the verdicts.
  const remove = db.$sqlite.prepare("DELETE FROM memory_conflicts WHERE new_id = ? AND old_id = ? AND kind = 'review' AND status = 'open'");
  for (const pair of pairs) remove.run(pair.newId, pair.oldId);
  return judgePairs(db, ctx, pairs, { sessionId: latest.id, workspaceId: latest.workspaceId, provider });
}

/* ------------------------------------------------------------------ one session */

function ruleTier(db: AccDatabase, ctx: ExtractContext, session: SessionInfo): RuleResult | null {
  const cursor = extractCursor(db, session.id, 'rule');
  const slice = loadSlice(db, session.id, { accHome: ctx.accHome, afterEventId: cursor });
  if (!slice || slice.eventCount === 0) return null;
  const candidates = [...detectFixes(slice), ...detectExplicit(slice)];
  const stored = storeCandidates(db, candidates, ctx.now);
  storeDetectedCorrections(db, detectCorrections(slice));
  if (cursor === null) storeFacts(db, session.workspaceId, ctx.now);
  const provider = providerFor(db, session);
  judgePairs(db, ctx, stored.ambiguous, { sessionId: session.id, workspaceId: session.workspaceId, provider });
  recordRun(db, {
    sessionId: session.id,
    method: 'rule',
    status: 'ok',
    lastEventId: slice.lastEventId,
    workspaceId: session.workspaceId,
    items: stored.created + stored.merged,
    trigger: ctx.trigger,
    now: ctx.now,
  });
  return { created: stored.created, merged: stored.merged, pending: stored.pending };
}

function llmTier(db: AccDatabase, ctx: ExtractContext, session: SessionInfo): LlmResult | null {
  const provider = providerFor(db, session);
  if (!ctx.llmEnabled) return { status: 'off', created: 0, merged: 0 };
  if (!provider) return null;
  const cursor = extractCursor(db, session.id, 'llm');
  const slice: SessionSlice | null = loadSlice(db, session.id, { accHome: ctx.accHome, afterEventId: cursor });
  if (!slice || slice.eventCount === 0) return null;
  const base = { sessionId: session.id, workspaceId: session.workspaceId, trigger: ctx.trigger, now: ctx.now } as const;
  const excerpt = buildExcerpt(slice);
  // A repo without content has no prompts, so there is nothing an LLM could add to what the rules read.
  if (slice.content === 'off' || excerpt.prompts === 0) {
    recordRun(db, {
      ...base,
      method: 'llm',
      status: 'ok',
      lastEventId: slice.lastEventId,
      items: 0,
      error: slice.content === 'off' ? 'content off: rule tier only' : 'no prompts in this part',
    });
    return { status: 'none', provider, created: 0, merged: 0 };
  }
  if (recentFailure(db, session.id, ctx.now)) return { status: 'backoff', provider, created: 0, merged: 0 };
  const allowed = llmAllowed(db, ctx, provider, session.workspaceId);
  if (!allowed.ok) {
    if (allowed.status === 'unavailable') recordRun(db, { ...base, method: 'llm', status: 'unavailable', error: allowed.error ?? null, tool: null });
    return { status: allowed.status, provider, created: 0, merged: 0, error: allowed.error };
  }
  ctx.used[provider] = (ctx.used[provider] ?? 0) + 1;
  const prompt = buildPrompt(excerpt, { repo: session.workspaceId, tool: session.targetId });
  const outcome = runProvider(provider, prompt, ctx.runner);
  const parsed = outcome.ok ? parseItems(outcome.stdout) : { items: [], dropped: 0, error: outcome.error };
  if (!outcome.ok || parsed.error) {
    const error = outcome.error ?? parsed.error ?? 'unknown error';
    recordRun(db, { ...base, method: 'llm', status: 'error', error, tool: provider, inputBytes: excerpt.bytes, durationMs: outcome.durationMs });
    return { status: 'error', provider, created: 0, merged: 0, error };
  }
  const lastTurn = excerpt.turns[excerpt.turns.length - 1] ?? null;
  const candidates: Candidate[] = parsed.items.map((item) => ({
    text: item.text,
    type: item.type,
    scope: item.scope,
    workspace: session.workspaceId,
    method: 'llm' as MemoryMethod,
    confidence: item.confidence,
    source: {
      sessionId: session.id,
      turnIndex: item.turns.find((turn) => excerpt.turns.includes(turn)) ?? lastTurn,
      eventId: slice.lastEventId,
      method: 'llm',
    },
    entities: item.entities,
    evidence: 'none' as const,
  }));
  const stored = storeCandidates(db, candidates, ctx.now);
  judgePairs(db, ctx, stored.ambiguous, { sessionId: session.id, workspaceId: session.workspaceId, provider });
  recordRun(db, {
    ...base,
    method: 'llm',
    status: 'ok',
    lastEventId: slice.lastEventId,
    tool: provider,
    items: stored.created + stored.merged,
    inputBytes: excerpt.bytes,
    durationMs: outcome.durationMs,
    error: parsed.dropped ? `${parsed.dropped} item(s) failed the schema and were dropped` : null,
  });
  return { status: 'ok', provider, created: stored.created, merged: stored.merged };
}

/** Run both tiers on the part of one session that is new. A session under 3 turns, or in a repo with memory off, is skipped. */
export function extractSession(db: AccDatabase, sessionId: string, ctx: ExtractContext): SessionRun {
  const session = getSessionInfo(db, sessionId);
  if (!session) return { sessionId, workspaceId: '', skipped: 'no such session', rule: null, llm: null };
  const base = { sessionId, workspaceId: session.workspaceId };
  if (session.turns < MIN_TURNS) return { ...base, skipped: `fewer than ${MIN_TURNS} turns`, rule: null, llm: null };
  if (session.workspaceId === UNASSIGNED_WORKSPACE) return { ...base, skipped: 'not in a registered repo', rule: null, llm: null };
  if (!memorySettings(db, session.workspaceId).enabled) return { ...base, skipped: 'memory is off for this repo', rule: null, llm: null };
  const rule = ruleTier(db, ctx, session);
  const llm = llmTier(db, ctx, session);
  return { ...base, rule, llm };
}

/* ------------------------------------------------------------------ choosing what to run */

export interface Pending {
  sessionId: string;
  workspaceId: string;
  trigger: Trigger;
  rule: boolean;
  llm: boolean;
  lastEventAt: string;
}

function unprocessed(db: AccDatabase, sessionId: string, cursor: string | null): { count: number; firstTs: number | null } {
  const seq = cursor ? (db.$sqlite.prepare('SELECT seq FROM agent_events WHERE id = ?').get(cursor) as { seq: number } | undefined)?.seq : undefined;
  const row = db.$sqlite.prepare('SELECT COUNT(*) AS n, MIN(ts) AS first FROM agent_events WHERE session_id = ? AND seq > ?').get(sessionId, seq ?? -1) as {
    n: number;
    first: string | null;
  };
  return { count: Number(row.n), firstTs: row.first ? Date.parse(row.first) : null };
}

function dueFor(session: SessionInfo, data: { count: number; firstTs: number | null }, now: number): Trigger | null {
  if (data.count === 0 || data.firstTs === null) return null;
  const ended =
    session.endedAt !== null || session.status === 'ended' || session.status === 'error' || now - Date.parse(session.lastEventAt) >= INTERRUPT_AFTER_MS;
  if (ended) return 'end';
  return now - data.firstTs >= HOURLY_MS ? 'hourly' : null;
}

/** Sessions that are due for a run now (spec §4.2): ended or quiet, or a running one with about an hour of new data. */
export function pendingSessions(db: AccDatabase, options: { now?: number; days?: number; limit?: number; llm?: boolean } = {}): Pending[] {
  const now = options.now ?? Date.now();
  const since = new Date(now - (options.days ?? 30) * 86_400_000).toISOString();
  const sessions = db.$sqlite
    .prepare(
      `SELECT id, target_id AS targetId, surface, workspace_id AS workspaceId, started_at AS startedAt, last_event_at AS lastEventAt, ended_at AS endedAt, status, turns FROM agent_sessions WHERE turns >= ? AND MAX(last_event_at, COALESCE(imported_at, '')) >= ? ORDER BY last_event_at DESC LIMIT ?`
    )
    .all(MIN_TURNS, since, options.limit ?? 200) as unknown as SessionInfo[];
  const out: Pending[] = [];
  for (const session of sessions) {
    if (session.workspaceId === UNASSIGNED_WORKSPACE || !memorySettings(db, session.workspaceId).enabled) continue;
    const rule = dueFor(session, unprocessed(db, session.id, extractCursor(db, session.id, 'rule')), now);
    let llm: Trigger | null = null;
    const provider = providerFor(db, session);
    if (
      options.llm !== false &&
      provider &&
      memorySettings(db, session.workspaceId).dailyLlmLimit > llmCallsToday(db, provider, now) &&
      !recentFailure(db, session.id, now)
    ) {
      llm = dueFor(session, unprocessed(db, session.id, extractCursor(db, session.id, 'llm')), now);
    }
    if (!rule && !llm) continue;
    out.push({
      sessionId: session.id,
      workspaceId: session.workspaceId,
      trigger: rule ?? llm!,
      rule: Boolean(rule),
      llm: Boolean(llm),
      lastEventAt: session.lastEventAt,
    });
  }
  return out;
}

export interface BatchResult {
  sessions: number;
  runs: SessionRun[];
}

/** Run every session that is due, newest first. `maxSessions` bounds one pass. */
export function runPending(db: AccDatabase, options: ExtractOptions & { maxSessions?: number }): BatchResult {
  const ctx = makeContext(options);
  const due = pendingSessions(db, { now: ctx.now, llm: ctx.llmEnabled }).slice(0, options.maxSessions ?? 20);
  const runs: SessionRun[] = [];
  for (const item of due) {
    ctx.trigger = item.trigger;
    runs.push(extractSession(db, item.sessionId, ctx));
  }
  try {
    retryReviewPairs(db, ctx);
  } catch {
    // Needs-review pairs simply stay in the queue.
  }
  return { sessions: due.length, runs };
}

/* ------------------------------------------------------------------ backfill */

export interface BackfillOptions extends ExtractOptions {
  days?: number;
}

export interface BackfillResult {
  sessions: number;
  skipped: number;
  rule: { created: number; merged: number };
  llm: { calls: number; created: number; merged: number; errors: number; limited: number };
  runs: SessionRun[];
}

/**
 * Process the sessions of the last `days` days, newest first: the rule tier for every session, the LLM tier while the
 * daily limits (and the caps of this invocation) allow.
 */
export function backfill(db: AccDatabase, options: BackfillOptions): BackfillResult {
  const ctx = makeContext({ ...options, trigger: 'backfill' });
  const since = new Date(ctx.now - (options.days ?? 30) * 86_400_000).toISOString();
  const ids = (
    db.$sqlite
      .prepare("SELECT id FROM agent_sessions WHERE MAX(last_event_at, COALESCE(imported_at, '')) >= ? AND turns >= ? ORDER BY last_event_at DESC")
      .all(since, MIN_TURNS) as {
      id: string;
    }[]
  ).map((row) => row.id);
  const result: BackfillResult = {
    sessions: 0,
    skipped: 0,
    rule: { created: 0, merged: 0 },
    llm: { calls: 0, created: 0, merged: 0, errors: 0, limited: 0 },
    runs: [],
  };
  for (const id of ids) {
    const run = extractSession(db, id, ctx);
    result.runs.push(run);
    if (run.skipped) {
      result.skipped += 1;
      continue;
    }
    result.sessions += 1;
    if (run.rule) {
      result.rule.created += run.rule.created;
      result.rule.merged += run.rule.merged;
    }
    if (run.llm) {
      if (run.llm.status === 'ok') {
        result.llm.calls += 1;
        result.llm.created += run.llm.created;
        result.llm.merged += run.llm.merged;
      } else if (run.llm.status === 'error') {
        result.llm.calls += 1;
        result.llm.errors += 1;
      } else if (run.llm.status === 'limit' || run.llm.status === 'capped') result.llm.limited += 1;
    }
  }
  try {
    retryReviewPairs(db, ctx);
  } catch {
    // Left for the next pass.
  }
  return result;
}
