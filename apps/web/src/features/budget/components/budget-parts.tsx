'use client';

import type { BudgetPart } from '@acc/core';
import { Tag } from '@acc/ui/components/tag';
import { fillConfirm } from '@/components/common/confirm';
import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { BUDGET_DICT, type BudgetKey } from '@/features/budget/dict';

export type Level = 'ok' | 'warn' | 'over';

/** Copy of the budget screens, with `{name}` placeholders filled. */
export function useBt() {
  const lang = useLocale();
  return (key: BudgetKey, vars: Record<string, string | number | undefined> = {}) =>
    fillConfirm(
      pick(BUDGET_DICT[key], lang),
      Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, value === undefined ? undefined : String(value)]))
    );
}

export const PART_ORDER: BudgetPart[] = ['rules', 'skills', 'mcp', 'memory', 'handoff'];

/** Chart tokens of the Thủy palette: no amber or brown. */
export const PART_COLOR: Record<BudgetPart, string> = {
  rules: 'bg-chart-1',
  skills: 'bg-chart-2',
  mcp: 'bg-chart-3',
  memory: 'bg-chart-4',
  handoff: 'bg-chart-5',
};

export const nf = (value: number): string => value.toLocaleString('en-US');

/** A level shown as text as well as colour. */
export function LevelTag({ level }: { level: Level }) {
  const t = useBt();
  if (level === 'ok') return null;
  return (
    <Tag className={level === 'over' ? 'text-error' : 'text-drift'} data-level={level}>
      {t(level === 'over' ? 'b.level.over' : 'b.level.warn')}
    </Tag>
  );
}
