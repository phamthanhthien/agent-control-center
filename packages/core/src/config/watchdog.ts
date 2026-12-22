import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const WATCHDOG_THRESHOLDS = {
  stuckMinutes: [2, 120, 10],
  approvalMinutes: [1, 120, 15],
  failureCount: [2, 500, 3],
  failureMinutes: [1, 120, 10],
  churnEdits: [2, 500, 6],
  toolCalls: [1, 499, 150],
  compactions: [1, 500, 2],
  contextPct: [1, 100, 90],
} as const;

/** What ACC may do to a hosted session the watchdog flagged (design section 7.4). Set per workspace; 'off' is the default. */
export const WATCHDOG_ACTIONS = ['off', 'nudge', 'nudge-then-stop'] as const;
export type WatchdogActionMode = (typeof WATCHDOG_ACTIONS)[number];
export const isWatchdogActionMode = (value: unknown): value is WatchdogActionMode => WATCHDOG_ACTIONS.some((mode) => mode === value);
/** A nudged session that has not finished a turn after this long is stopped (only with nudge-then-stop). */
export const NUDGE_STOP_AFTER_MS = 5 * 60_000;

type Threshold = keyof typeof WATCHDOG_THRESHOLDS;
const thresholds = Object.entries(WATCHDOG_THRESHOLDS) as [Threshold, readonly [number, number, number]][];
export const watchdogThresholdSchema = z
  .object(
    Object.fromEntries(thresholds.map(([key, [min, max]]) => [key, z.number().int().min(min).max(max).optional()])) as Record<
      Threshold,
      z.ZodOptional<z.ZodNumber>
    >
  )
  .strict();
export const teamWatchdogSchema = watchdogThresholdSchema.extend({
  maxCost: z.number().positive().optional(),
  maxTokens: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
});
export type WatchdogSettings = Record<Threshold, number>;
export const DEFAULT_WATCHDOG_SETTINGS = Object.fromEntries(thresholds.map(([key, [, , fallback]]) => [key, fallback])) as WatchdogSettings;

const fileSchema = z
  .object({
    ...Object.fromEntries(thresholds.map(([key]) => [key, z.number().optional()])),
    enabled: z.boolean().optional(),
  })
  .strict();

export function loadWatchdogSettings(home: string): { settings: WatchdogSettings | null; error?: string } {
  try {
    const file = path.join(home, 'watchdog.json');
    const raw = fileSchema.parse(JSON.parse(readFileSync(file, 'utf8'))) as Partial<WatchdogSettings> & { enabled?: boolean };
    if (raw.enabled === false) return { settings: null };
    const settings = { ...DEFAULT_WATCHDOG_SETTINGS };
    for (const [key, [min, max, fallback]] of thresholds) {
      settings[key] = Math.min(max, Math.max(min, Math.round(raw[key] ?? fallback)));
    }
    return { settings };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { settings: { ...DEFAULT_WATCHDOG_SETTINGS } };
    return { settings: null, error: 'watchdog.json is unreadable or invalid. Session watchdog is disabled.' };
  }
}
