import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { AgentEvent, ContentRecord } from '@acc/core';
import { trimSlashes, type ShellMode } from './util.js';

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

/**
 * `content.json` lists the registered workspace roots whose session content is recorded: `{ "roots": ["/abs/repo"] }`.
 * `acc` writes it from the database, so the hot path never opens SQLite. Missing file or empty list means content is off.
 */
export function readContentRoots(home: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(path.join(home, 'content.json'), 'utf8')) as { roots?: unknown };
    return Array.isArray(parsed.roots) ? parsed.roots.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function foldPath(value: string): string {
  const posix = trimSlashes(value.replace(/\\/g, '/'));
  return process.platform === 'win32' || process.platform === 'darwin' ? posix.toLowerCase() : posix;
}

/** True when `root` is inside a workspace with content on. */
export function contentEnabledFor(home: string, root: string | undefined): boolean {
  if (!root) return false;
  const target = foldPath(root);
  return readContentRoots(home).some((item) => {
    const base = foldPath(item);
    return base.length > 0 && (target === base || target.startsWith(`${base}/`));
  });
}

/** Content spool: separate from the metadata spool, owner-only permissions (PRIVACY: never leaves this machine). */
export function contentSpoolFile(home: string, target: string, now: Date, platform: string, pid: number): string {
  const day = now.toISOString().slice(0, 10).replace(/-/g, '');
  const safe = target.replace(/[^\w-]/g, '_').slice(0, 30);
  const suffix = platform === 'win32' ? `-${pid}` : '';
  return path.join(home, 'content-spool', `${day}-${safe}${suffix}.ndjson`);
}

export function appendContent(file: string, record: ContentRecord): void {
  const data = `${JSON.stringify(record)}\n`;
  try {
    appendFileSync(file, data, { mode: 0o600 });
  } catch {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    appendFileSync(file, data, { mode: 0o600 });
  }
}
