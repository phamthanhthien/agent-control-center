import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { contentHash, joinInside, removeAccHooks, type HooksFormat } from '@acc/core';

/*
 * Taking ACC's part back out of a repo file. Shared by `acc workspace delete` (every managed file) and `acc sync` (files
 * of an AI tool that was switched off since the last sync).
 */

/**
 * Writes `content` through a temporary file. Returns false and leaves the file untouched when it already holds exactly
 * this content: IDEs watch `hooks.json` and `mcp.json` and reload (and restart MCP servers) on every rewrite, so a
 * no-op sync at each session start must not change the mtime.
 */
export function writeAtomic(file: string, content: string): boolean {
  try {
    if (existsSync(file) && readFileSync(file, 'utf8') === content) return false;
  } catch {
    // Unreadable: fall through and write.
  }
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.acc-tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, file);
  return true;
}

/** MCP server key every config uses now. The old key was `acc`. */
export const MCP_KEY = 'agent-control-center';
export const OLD_MCP_KEY = 'acc';

const MCP_FILES = new Set(['.cursor/mcp.json', '.kiro/settings/mcp.json', '.mcp.json']);
const TOML_BEGIN = '# >>> agent-control-center';
const TOML_END = '# <<< agent-control-center';
const REGION = /\n*<!-- acc:begin -->[\s\S]*?<!-- acc:end -->\n?/;

function hooksFormatOf(rel: string): HooksFormat | null {
  if (rel === '.cursor/hooks.json') return 'cursor-v1';
  if (rel.startsWith('.kiro/hooks/') && rel.endsWith('.json')) return 'kiro-v1';
  if (rel === '.codex/hooks.json') return 'codex-hooks';
  if (rel === '.claude/settings.json' || rel === '.claude/settings.local.json') return 'claude-settings';
  return null;
}

function isAccServer(entry: unknown): boolean {
  const args = (entry as { args?: unknown })?.args;
  return Array.isArray(args) && args.includes('mcp') && args.includes('serve');
}

/** The file without ACC's part, or null when nothing of the owner's is left. Undefined: not a merged file. */
export function withoutAcc(rel: string, text: string): string | null | undefined {
  const format = hooksFormatOf(rel);
  if (format) {
    let rest: string | null;
    try {
      rest = removeAccHooks(text, format);
    } catch {
      return undefined;
    }
    // Claude settings also carry ACC's MCP enablement and the owner's own keys; only an empty object goes.
    if (rest !== null && format === 'claude-settings') {
      try {
        if (Object.keys(JSON.parse(rest) as object).length === 0) return null;
      } catch {
        // Keep what is there.
      }
    }
    return rest;
  }
  if (MCP_FILES.has(rel)) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return undefined;
    }
    const servers = (parsed.mcpServers ?? {}) as Record<string, unknown>;
    delete servers[MCP_KEY];
    if (isAccServer(servers[OLD_MCP_KEY])) delete servers[OLD_MCP_KEY];
    if (Object.keys(servers).length === 0) delete parsed.mcpServers;
    else parsed.mcpServers = servers;
    return Object.keys(parsed).length === 0 ? null : `${JSON.stringify(parsed, null, 2)}\n`;
  }
  if (rel.endsWith('.toml') && text.includes(TOML_BEGIN)) {
    const begin = text.indexOf(TOML_BEGIN);
    const end = text.indexOf(TOML_END, begin);
    if (end < 0) return undefined;
    const rest = `${text.slice(0, begin)}${text.slice(end + TOML_END.length)}`.replace(/\n{3,}/g, '\n\n').trim();
    return rest ? `${rest}\n` : null;
  }
  if (REGION.test(text)) {
    const rest = text.replace(REGION, '\n').trim();
    return rest ? `${rest}\n` : null;
  }
  return undefined;
}

/** Remove the folders ACC emptied, up to (not including) the repo root. */
export function dropEmptyDirs(repo: string, rel: string): void {
  let dir = path.dirname(path.join(repo, rel));
  const top = path.resolve(repo);
  while (path.resolve(dir).startsWith(`${top}${path.sep}`)) {
    try {
      if (readdirSync(dir).length > 0) return;
      rmdirSync(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

export type CleanResult = 'deleted' | 'cleaned' | 'kept-modified' | 'missing';

/**
 * What cleaning one workspace file would do, without touching it. A file only ACC writes goes unless it was edited by
 * hand (its hash differs from the one ACC recorded); a shared file loses ACC's part and goes once nothing else is left.
 */
export function planClean(repo: string, rel: string, hash: string): { result: CleanResult; rest?: string } {
  const file = joinInside(repo, rel, { linkLeaf: true });
  if (!existsSync(file)) return { result: 'missing' };
  const text = readFileSync(file, 'utf8');
  const rest = withoutAcc(rel, text);
  if (rest === undefined) return { result: contentHash(text) === hash ? 'deleted' : 'kept-modified' };
  if (rest === null) return { result: 'deleted' };
  return { result: 'cleaned', rest };
}

/** Clean one workspace file as `planClean` describes, then drop folders it left empty. */
export function cleanAccFile(repo: string, rel: string, hash: string): CleanResult {
  const plan = planClean(repo, rel, hash);
  const file = joinInside(repo, rel, { linkLeaf: true });
  if (plan.result === 'deleted') rmSync(file, { force: true });
  else if (plan.result === 'cleaned' && plan.rest !== undefined) writeAtomic(file, plan.rest);
  else return plan.result;
  dropEmptyDirs(repo, rel);
  return plan.result;
}
