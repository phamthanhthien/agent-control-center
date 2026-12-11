import type { McpServer } from '../config/load.js';
import type { Candidate, InstallKind } from './discover.js';
import { trimEndChars } from '../text/linear.js';

/**
 * What an install would do that deserves a second look: commands an MCP server would run, scripts shipped in a skill
 * folder, network links in the text, and names that already exist.
 */

export interface SafetyReport {
  /** The command line each MCP server would start (or the URL it connects to). */
  commands: { server: string; line: string }[];
  /** Files that look runnable: shell, PowerShell, scripts and binaries by extension or shebang. */
  scripts: { item: string; path: string }[];
  /** Distinct http(s) links in the text, up to 20. */
  urls: string[];
  /** Environment variables an MCP server asks for (names only; values are never shown). */
  envNames: string[];
}

const SCRIPT_EXT = /\.(sh|bash|zsh|fish|ps1|psm1|bat|cmd|js|mjs|cjs|ts|py|rb|pl|php|exe|dll|so|dylib|jar|command)$/i;
const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]}]+/g;
const MAX_URLS = 20;

export function emptySafety(): SafetyReport {
  return { commands: [], scripts: [], urls: [], envNames: [] };
}

function addUrls(into: Set<string>, text: string): void {
  for (const match of text.matchAll(URL_PATTERN)) {
    if (into.size >= MAX_URLS) return;
    into.add(trimEndChars(match[0], '.,;:'));
  }
}

export function commandLine(server: McpServer): string {
  if (server.url) return server.url;
  return [server.command ?? '', ...(server.args ?? [])].join(' ').trim();
}

export function analyzeSafety(candidates: readonly Candidate[], servers: readonly McpServer[] = []): SafetyReport {
  const urls = new Set<string>();
  const report = emptySafety();
  for (const candidate of candidates) {
    for (const file of candidate.files) {
      const text = file.data.toString('utf8');
      if (SCRIPT_EXT.test(file.path) || (candidate.kind === 'skill' && file.path !== 'SKILL.md' && text.startsWith('#!'))) {
        report.scripts.push({ item: `${candidate.kind}:${candidate.id}`, path: file.path });
      }
      addUrls(urls, text);
    }
  }
  for (const server of servers) {
    report.commands.push({ server: server.id, line: commandLine(server) });
    if (server.url) addUrls(urls, server.url);
    for (const name of Object.keys(server.env ?? {})) if (!report.envNames.includes(name)) report.envNames.push(name);
  }
  report.urls = [...urls];
  return report;
}

export interface Clash {
  kind: InstallKind;
  id: string;
  /** Where the existing item lives. */
  where: 'registry' | 'library' | 'project';
  /** Set when the existing item is one the quick installer put there (it can be replaced and updated). */
  installed: boolean;
  /** A free name to offer for a rename. */
  suggestion: string;
}

/** The first `<id>-2`, `<id>-3`, ... that is not taken. */
export function freeName(id: string, taken: ReadonlySet<string>): string {
  for (let n = 2; n < 1000; n += 1) {
    const next = `${id}-${n}`;
    if (!taken.has(next)) return next;
  }
  return `${id}-${Date.now()}`;
}
