import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { accHomeDir } from '@acc/hooks-runtime';

export type ShellMode = 'off' | 'program' | 'program+sub';

export interface TelemetryConfig {
  enabled: boolean;
  retentionDays: number;
  shell: ShellMode;
  probe: boolean;
}

function home(): string {
  return accHomeDir(process.env);
}

export function telemetryFlagPath(): string {
  return path.join(home(), 'telemetry.on');
}

export function probeFlagPath(): string {
  return path.join(home(), 'probe.on');
}

export function spoolDir(): string {
  return path.join(home(), 'spool');
}

function machineFile(): string {
  return path.join(home(), 'machine.yaml');
}

function readMachineRaw(): Record<string, unknown> | null {
  try {
    const raw = parseYaml(readFileSync(machineFile(), 'utf8')) as unknown;
    return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Settings from `machine.yaml` (spec-phase1 §8.3). The flag file is the source of truth for "on" because the hot path only reads that. */
export function readTelemetryConfig(): TelemetryConfig {
  const section = (readMachineRaw()?.telemetry ?? {}) as { retention?: { days?: number }; shell?: string };
  const shell: ShellMode = section.shell === 'off' || section.shell === 'program' || section.shell === 'program+sub' ? section.shell : 'program+sub';
  const days = section.retention?.days;
  return { enabled: existsSync(telemetryFlagPath()), retentionDays: typeof days === 'number' && days > 0 ? days : 180, shell, probe: probeActive() };
}

export function probeActive(now = Date.now()): boolean {
  try {
    const started = Number(readFileSync(probeFlagPath(), 'utf8').trim());
    return Number.isFinite(started) && now - started < 24 * 3600 * 1000;
  } catch {
    return false;
  }
}

/** Mirror the flags into `machine.yaml` so humans can read them. Skipped when the machine is not initialised yet. */
function mirrorToMachine(patch: Record<string, unknown>): void {
  const raw = readMachineRaw();
  if (!raw) return;
  const section = (raw.telemetry ?? {}) as Record<string, unknown>;
  raw.telemetry = { ...section, ...patch };
  const temporary = `${machineFile()}.${process.pid}.acc-tmp`;
  writeFileSync(temporary, stringifyYaml(raw));
  renameSync(temporary, machineFile());
}

export function setTelemetry(on: boolean): void {
  if (on) {
    const config = readTelemetryConfig();
    mkdirSync(home(), { recursive: true });
    writeFileSync(telemetryFlagPath(), JSON.stringify({ shell: config.shell }));
  } else rmSync(telemetryFlagPath(), { force: true });
  mirrorToMachine({ enabled: on });
}

export function setProbe(on: boolean): void {
  if (on) {
    mkdirSync(home(), { recursive: true });
    writeFileSync(probeFlagPath(), String(Date.now()));
  } else rmSync(probeFlagPath(), { force: true });
  mirrorToMachine({ probe: on });
}

const STABLE_NODE_DIRS = ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin', 'C:\\Program Files\\nodejs'];

/**
 * `node` when the tool will find it on PATH, otherwise the absolute path of the node running ACC. Apps launched from the
 * Dock do not see nvm, fnm or volta (spec-phase1 §10.6).
 */
export function hookNode(override?: string): string {
  if (override) return override;
  const dir = path.dirname(process.execPath);
  return STABLE_NODE_DIRS.some((stable) => path.normalize(stable) === path.normalize(dir)) ? 'node' : process.execPath;
}
