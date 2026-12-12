import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { accHomeDir, guardStateDir, readGuardConfig } from '@acc/hooks-runtime';
import type { GuardHookOptions } from '@acc/core';

/**
 * Settings of the stuck loop breaker. `<ACC_HOME>/guard.json` is the single source: the hot path reads it, the hook
 * renderers read it to decide whether to add the blocking `PreToolUse` entries, and these commands write it.
 * A missing file means "on". It is not part of `machine.yaml`, which drops keys it does not know.
 */
export interface LoopGuardSettings {
  enabled: boolean;
  threshold: number;
  ttlMinutes: number;
  disabledRoots: string[];
}

function home(): string {
  return accHomeDir(process.env);
}

export function guardFile(): string {
  return path.join(home(), 'guard.json');
}

/** The settings in the file; defaults when there is none. An unreadable file reads as off, like the hot path does. */
export function readLoopSettings(): LoopGuardSettings {
  const config = readGuardConfig(home(), {});
  return { enabled: config.enabled, threshold: config.threshold, ttlMinutes: Math.round(config.ttlMs / 60_000), disabledRoots: config.disabledRoots };
}

/** Write the settings atomically. Keeps unknown keys of the file the user may have added. */
export function writeLoopSettings(settings: LoopGuardSettings): void {
  let rest: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(guardFile(), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) rest = parsed as Record<string, unknown>;
  } catch {
    // No file yet, or one that is unreadable and about to be replaced.
  }
  const loopPrevious = rest.loop && typeof rest.loop === 'object' && !Array.isArray(rest.loop) ? (rest.loop as Record<string, unknown>) : {};
  const next = {
    ...rest,
    v: 1,
    loop: { ...loopPrevious, enabled: settings.enabled, threshold: settings.threshold, ttlMinutes: settings.ttlMinutes, disabledRoots: settings.disabledRoots },
  };
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const temporary = `${guardFile()}.${process.pid}.acc-tmp`;
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, guardFile());
}

/** What the hook renderers get: the loop guard entries are added unless the user switched the guard off. */
export function guardRenderOptions(): GuardHookOptions {
  return { loop: readLoopSettings().enabled };
}

/** Delete every loop state file. Returns how many there were. */
export function resetLoopState(): number {
  const dir = guardStateDir(home());
  let count = 0;
  try {
    for (const name of readdirSync(dir)) {
      rmSync(path.join(dir, name), { force: true });
      count += 1;
    }
  } catch {
    // No state directory: nothing to reset.
  }
  return count;
}

export interface LoopGuardStatus extends LoopGuardSettings {
  file: string;
  fileExists: boolean;
  envOverride: boolean;
  activeFiles: number;
}

export function loopGuardStatus(): LoopGuardStatus {
  const settings = readLoopSettings();
  let activeFiles = 0;
  try {
    activeFiles = readdirSync(guardStateDir(home())).filter((name) => name.endsWith('.json')).length;
  } catch {
    // No state directory.
  }
  return {
    ...settings,
    file: guardFile(),
    fileExists: existsSync(guardFile()),
    envOverride: /^(0|off|false)$/i.test((process.env.ACC_LOOP_GUARD ?? '').trim()),
    activeFiles,
  };
}

export function formatLoopGuardStatus(status: LoopGuardStatus): string {
  const lines = [
    `loop guard ${status.enabled ? 'on' : 'off'} · blocks the ${status.threshold + 1}th identical call after ${status.threshold} identical failures · window ${status.ttlMinutes} min`,
    `settings ${status.fileExists ? status.file : `${status.file} (not written yet, defaults apply)`}`,
  ];
  if (status.envOverride) lines.push('ACC_LOOP_GUARD is set to off in this environment');
  if (status.disabledRoots.length > 0) lines.push(`off for: ${status.disabledRoots.join(', ')}`);
  lines.push(`${status.activeFiles} session state file${status.activeFiles === 1 ? '' : 's'} in ${guardStateDir(home())}`);
  return lines.join('\n');
}

/** `acc guard loop on|off [--threshold n] [--ttl minutes]`. Returns the text to print. */
export function setLoopGuard(options: { enabled?: boolean; threshold?: number; ttlMinutes?: number }): string {
  const current = readLoopSettings();
  const threshold = options.threshold ?? current.threshold;
  const ttlMinutes = options.ttlMinutes ?? current.ttlMinutes;
  if (!Number.isInteger(threshold) || threshold < 2 || threshold > 10) throw new Error('--threshold must be a whole number from 2 to 10');
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 120) throw new Error('--ttl must be a whole number of minutes from 1 to 120');
  writeLoopSettings({ ...current, enabled: options.enabled ?? current.enabled, threshold, ttlMinutes });
  return formatLoopGuardStatus(loopGuardStatus());
}
