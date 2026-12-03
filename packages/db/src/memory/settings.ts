import type { AccDatabase } from '../client.js';
import { configInjectDefault } from '@acc/core';
import type { MemoryStatus } from './types.js';

export type LlmProvider = 'kiro' | 'cursor' | 'off';

export interface MemorySettings {
  enabled: boolean;
  /** Memory block in the session-start inject. Off unless `defaults.inject` in acc.config.yaml is on or the repo was switched on. */
  inject: boolean;
  /** Which CLI extracts memories with an LLM. `null` follows the tool of the session (spec §4.3). */
  llmProvider: LlmProvider | null;
  dailyLlmLimit: number;
  /** Session-start block and `memory_search` use confirmed (`active`) memories only. On unless switched off. */
  confirmedOnly: boolean;
  /** Background review of the pending queue: `off`, `tag` (store tags only) or `apply` (also act on them). */
  autoReview: AutoReviewMode;
  /** Review calls per tool per day the background pass may make. Counts `review` runs only. */
  reviewDailyLimit: number;
}

export type AutoReviewMode = 'off' | 'tag' | 'apply';
export const AUTO_REVIEW_MODES: readonly AutoReviewMode[] = ['off', 'tag', 'apply'];

export const DEFAULT_DAILY_LLM_LIMIT = 20;
export const DEFAULT_REVIEW_DAILY_LIMIT = 20;

interface Row {
  workspace_id: string;
  enabled: string | null;
  inject: string | null;
  llm_provider: string | null;
  daily_llm_limit: number | null;
  confirmed_only: string | null;
  auto_review: string | null;
  review_daily_limit: number | null;
}

function rows(db: AccDatabase): Map<string, Row> {
  return new Map(
    (
      db.$sqlite
        .prepare('SELECT workspace_id, enabled, inject, llm_provider, daily_llm_limit, confirmed_only, auto_review, review_daily_limit FROM memory_settings')
        .all() as unknown as Row[]
    ).map((row) => [row.workspace_id, row])
  );
}

function resolve(all: Map<string, Row>, workspaceId: string): MemorySettings {
  const own = all.get(workspaceId);
  const global = all.get('*');
  const enabled = (own?.enabled ?? global?.enabled ?? 'on') === 'on';
  const injectDefault = configInjectDefault() ? 'on' : 'off';
  const inject = (own?.inject ?? global?.inject ?? injectDefault) === 'on';
  const provider = (own?.llm_provider ?? global?.llm_provider ?? null) as LlmProvider | null;
  return {
    enabled,
    inject: enabled && inject,
    llmProvider: provider,
    dailyLlmLimit: own?.daily_llm_limit ?? global?.daily_llm_limit ?? DEFAULT_DAILY_LLM_LIMIT,
    confirmedOnly: (own?.confirmed_only ?? global?.confirmed_only ?? 'on') === 'on',
    autoReview: (own?.auto_review ?? global?.auto_review ?? 'off') as AutoReviewMode,
    reviewDailyLimit: own?.review_daily_limit ?? global?.review_daily_limit ?? DEFAULT_REVIEW_DAILY_LIMIT,
  };
}

/** Effective switches of one repo: its own row, then the global row (`*`), then the built-in default. */
export function memorySettings(db: AccDatabase, workspaceId: string): MemorySettings {
  return resolve(rows(db), workspaceId);
}

/**
 * Statuses a read for an agent may return: `active` only while the repo (or the global row) asks for confirmed memories,
 * unless the caller opted in to pending ones. Setting off returns both, like before.
 */
export function agentStatuses(db: AccDatabase, workspaceId: string | null | undefined, includePending = false): MemoryStatus[] {
  const confirmedOnly = memorySettings(db, workspaceId || '*').confirmedOnly;
  return confirmedOnly && !includePending ? ['active'] : ['active', 'pending'];
}

export function listMemorySettings(db: AccDatabase): ({ workspaceId: string } & MemorySettings)[] {
  const all = rows(db);
  const ids = (db.$sqlite.prepare('SELECT id FROM workspaces ORDER BY id').all() as { id: string }[]).map((row) => row.id);
  return ids.map((workspaceId) => ({ workspaceId, ...resolve(all, workspaceId) }));
}

export type MemorySettingKey = 'enabled' | 'inject' | 'llm_provider' | 'daily_llm_limit' | 'vectors' | 'confirmed_only' | 'auto_review' | 'review_daily_limit';

/** `workspaceId` `'*'` sets the global switch. A `null` value removes the override. */
export function setMemorySetting(db: AccDatabase, workspaceId: string, key: MemorySettingKey, value: string | number | null, now: number = Date.now()): void {
  db.$sqlite
    .prepare(
      `INSERT INTO memory_settings (workspace_id, ${key}, updated_at) VALUES (?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET ${key} = excluded.${key}, updated_at = excluded.updated_at`
    )
    .run(workspaceId, value, new Date(now).toISOString());
}

/** Hybrid (vector) search switch. One global switch, on unless the `*` row says off. */
export function vectorsEnabled(db: AccDatabase): boolean {
  const row = db.$sqlite.prepare("SELECT vectors FROM memory_settings WHERE workspace_id = '*'").get() as { vectors: string | null } | undefined;
  return (row?.vectors ?? 'on') === 'on';
}
