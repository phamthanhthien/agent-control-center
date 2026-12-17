import { THRESHOLD_KEYS } from '@/features/budget/lib/budget';
import type { BudgetLimits } from '@/services/api/writes';

/** The largest limit the server takes. */
export const BUDGET_LIMIT_MAX = 10_000_000;

/** The four limits as whole numbers from 0 to 10,000,000, or null when one field is anything else. */
export function parseLimits(texts: Record<keyof BudgetLimits, string>): BudgetLimits | null {
  const out = {} as BudgetLimits;
  for (const key of THRESHOLD_KEYS) {
    const text = texts[key].trim();
    const value = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value > BUDGET_LIMIT_MAX) return null;
    out[key] = value;
  }
  return out;
}
