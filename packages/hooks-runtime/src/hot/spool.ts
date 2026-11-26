import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { AgentEvent } from '@acc/core';
import type { ShellMode } from './util.js';

export const MAX_LINE = 3900;
const PROBE_TTL_MS = 24 * 3600 * 1000;

export function accHomeDir(env: Record<string, string | undefined>): string {
  return env.ACC_HOME ?? path.join(homedir(), '.acc');
}

export interface TelemetryFlag {
  shell: ShellMode;
}

/** `telemetry.on` carries the settings the hot path needs, so it never parses YAML. Null means telemetry is off. */
export function readTelemetryFlag(home: string): TelemetryFlag | null {
  let raw: string;
  try {
    raw = readFileSync(path.join(home, 'telemetry.on'), 'utf8');
  } catch {
    return null;
  }
  let shell: ShellMode = 'program+sub';
  try {
    const parsed = JSON.parse(raw) as { shell?: string };
    if (parsed.shell === 'off' || parsed.shell === 'program' || parsed.shell === 'program+sub') shell = parsed.shell;
  } catch {
    // An empty or hand-made flag file still means "on".
  }
  return { shell };
}

/** Probe mode is on when `probe.on` holds a start time younger than 24 hours. */
export function probeActive(home: string, now: number): boolean {
  try {
    const started = Number(readFileSync(path.join(home, 'probe.on'), 'utf8').trim());
    return Number.isFinite(started) && now - started < PROBE_TTL_MS;
  } catch {
    return false;
  }
}

export function spoolFile(home: string, target: string, now: Date, platform: string, pid: number): string {
  const day = now.toISOString().slice(0, 10).replace(/-/g, '');
  const safe = target.replace(/[^\w-]/g, '_').slice(0, 30);
  // Windows holds a lock on files that are open, so every process gets its own file there.
  const suffix = platform === 'win32' ? `-${pid}` : '';
  return path.join(home, 'spool', `${day}-${safe}${suffix}.ndjson`);
}

export function serializeEvent(event: AgentEvent): string | null {
  let line = JSON.stringify(event);
  if (line.length > MAX_LINE && event.probeKeys) {
    const trimmed = { ...event };
    delete trimmed.probeKeys;
    line = JSON.stringify(trimmed);
  }
  return line.length > MAX_LINE ? null : line;
}

export function appendEvents(file: string, events: AgentEvent[]): void {
  const lines = events.map(serializeEvent).filter((line): line is string => line !== null);
  if (lines.length === 0) return;
  const data = `${lines.join('\n')}\n`;
  try {
    appendFileSync(file, data);
  } catch {
    // The spool directory does not exist yet on the first event of a machine.
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, data);
  }
}
