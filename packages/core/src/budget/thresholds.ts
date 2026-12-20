import type { AgentSummary, BudgetPart } from './breakdown.js';

export interface BudgetThresholds {
  /** Always-on rules, tokens per agent. */
  rules: number;
  /** Skill and on-demand rule descriptions. */
  skills: number;
  /** Everything an agent gets before the first prompt. */
  total: number;
  /** Most skills one bundle (registry, a Spec Kit source or a tool) may give an agent. */
  bundleSkills: number;
}

export const DEFAULT_THRESHOLDS: BudgetThresholds = { rules: 5000, skills: 3000, total: 15000, bundleSkills: 10 };

export const THRESHOLD_KEYS = ['rules', 'skills', 'total', 'bundleSkills'] as const;

export type Level = 'ok' | 'warn' | 'over';

/** Share of a limit at which a bar turns to a warning. */
export const WARN_SHARE = 0.8;

/** A limit of 0 (or less) switches the check off. */
export function levelOf(tokens: number, limit: number): Level {
  if (!(limit > 0)) return 'ok';
  if (tokens > limit) return 'over';
  return tokens >= limit * WARN_SHARE ? 'warn' : 'ok';
}

export interface BudgetWarning {
  code: 'rules' | 'skills' | 'total' | 'bundle' | 'gateway';
  level: 'warn' | 'over';
  tokens: number;
  limit: number;
  /** Set for `bundle`. */
  bundle?: string;
  /** Set for `bundle`: skills in the bundle. */
  count?: number;
}

export interface BudgetEvaluation {
  levels: Record<'rules' | 'skills' | 'total', Level>;
  warnings: BudgetWarning[];
}

const LIMITED: Extract<BudgetPart, 'rules' | 'skills'>[] = ['rules', 'skills'];

export function evaluateBudget(summary: AgentSummary, thresholds: BudgetThresholds): BudgetEvaluation {
  const levels = {
    rules: levelOf(summary.parts.rules, thresholds.rules),
    skills: levelOf(summary.parts.skills, thresholds.skills),
    total: levelOf(summary.total, thresholds.total),
  };
  const warnings: BudgetWarning[] = [];
  for (const part of LIMITED) {
    const level = levels[part];
    if (level !== 'ok') warnings.push({ code: part, level, tokens: summary.parts[part], limit: thresholds[part] });
  }
  if (levels.total !== 'ok') warnings.push({ code: 'total', level: levels.total, tokens: summary.total, limit: thresholds.total });
  if (thresholds.bundleSkills > 0) {
    const counts = new Map<string, number>();
    for (const entry of summary.items) if (entry.kind === 'skill' && entry.bundle) counts.set(entry.bundle, (counts.get(entry.bundle) ?? 0) + 1);
    for (const [bundle, count] of [...counts].sort((a, b) => a[0].localeCompare(b[0])))
      if (count > thresholds.bundleSkills) warnings.push({ code: 'bundle', level: 'warn', tokens: count, limit: thresholds.bundleSkills, bundle, count });
  }
  return { levels, warnings };
}
