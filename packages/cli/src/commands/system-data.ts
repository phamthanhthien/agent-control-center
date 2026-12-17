import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { arch } from 'node:os';
import path from 'node:path';
import { loadConfig, loadRegistry } from '@acc/core';
import type { SystemData } from '@acc/server/dashboard';
import { accHome, resolveAccRoot } from './engine.js';
import { tildify } from './privacy-data.js';

/*
 * Settings > Paths & database and Settings > About for the local server (GET /api/v1/settings/system).
 * Mirrors apps/web/src/lib/server/system.ts `readSettingsData` (the parts those two pages show).
 */

/** True when the SQLite header (bytes 18 and 19) says the file uses write-ahead logging. */
export function walEnabled(file: string): boolean {
  try {
    const fd = openSync(file, 'r');
    try {
      const buf = Buffer.alloc(20);
      readSync(fd, buf, 0, 20, 0);
      return buf[18] === 2 && buf[19] === 2;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

/** `SQLite · 12 KB · WAL on`, or null when the file does not exist. */
export function describeDatabase(file: string): string | null {
  if (!existsSync(file)) return null;
  const kb = statSync(file).size / 1024;
  const size = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`;
  return `SQLite · ${size}${walEnabled(file) ? ' · WAL on' : ''}`;
}

export function osLabel(platform: string): string {
  return platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : platform === 'linux' ? 'Linux' : platform;
}

/** The three registry totals the Paths card shows. */
export function registryCounts(registry: { rules: unknown[]; skills: unknown[]; prompts: unknown[] }): string {
  return `${registry.rules.length} rules · ${registry.skills.length} skills · ${registry.prompts.length} prompts`;
}

/** Folders of the registry (`rules/`), with the MCP server list shown as its file. */
export function registryEntries(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => (entry.name === 'mcp' && existsSync(path.join(dir, 'mcp', 'servers.yaml')) ? 'mcp/servers.yaml' : `${entry.name}/`));
}

/** `docs/spec-phase0.md v0.3` from the draft marker in the first 2000 characters, the bare path without one. */
export function specLabel(text: string): string {
  const version = /Draft v(\d+\.\d+)/.exec(text.slice(0, 2000))?.[1];
  return version ? `docs/spec-phase0.md v${version}` : 'docs/spec-phase0.md';
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `2026-01-31 09:05` in local time. */
export function formatDetected(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** This machine, from `<ACC_HOME>/machine.yaml` written by `acc init`. Null before init. */
export function readMachineFacts(home: string): SystemData['machine'] {
  const file = path.join(home, 'machine.yaml');
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const machineId = /^machineId:\s*(\S+)/m.exec(text)?.[1];
  if (!machineId) return null;
  const platform = /^platform:\s*(\S+)/m.exec(text)?.[1] ?? 'unknown';
  let detectedOn: string | null = null;
  try {
    detectedOn = formatDetected(statSync(file).mtime);
  } catch {
    detectedOn = null;
  }
  return {
    hostname: /^hostname:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? machineId,
    os: `${osLabel(platform)} · ${platform} · ${arch()}`,
    machineId,
    node: process.versions.node,
    detectedOn,
  };
}

/** Paths, registry, machine and build facts. Every part degrades to null or empty when it is missing. */
export function readSystemCore(options: { version: string; home?: string; root?: string }): SystemData {
  const home = options.home ?? accHome();
  const dbFile = path.join(home, 'acc.db');
  let registryPath: string | null = null;
  let registryContents: string[] = [];
  let counts: string | null = null;
  let rulesVersion: string | null = null;
  let spec: string | null = null;
  try {
    const root = options.root ?? resolveAccRoot(process.cwd());
    const dir = path.join(root, 'registry');
    if (existsSync(dir)) {
      registryPath = tildify(dir);
      registryContents = registryEntries(dir);
      counts = registryCounts(loadRegistry(root));
    }
    rulesVersion = loadConfig(path.join(root, 'acc.config.yaml')).rulesVersion;
    const specFile = path.join(root, 'docs', 'spec-phase0.md');
    if (existsSync(specFile)) spec = specLabel(readFileSync(specFile, 'utf8'));
  } catch {
    // No registry: the pages show dashes.
  }
  return {
    dbPath: tildify(dbFile),
    dbInfo: describeDatabase(dbFile),
    registryPath,
    registryContents,
    counts,
    machine: readMachineFacts(home),
    version: options.version,
    rulesVersion,
    spec,
  };
}
