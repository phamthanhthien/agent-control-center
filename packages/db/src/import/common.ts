import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermesHome as hermesHomeOf } from '@acc/core';

/*
 * Reading the chat history that agents keep for themselves (spec: acc sessions import). Everything here is read-only:
 * SQLite files are copied to a temp folder first (the agent may be running and holding a lock on the original), plain
 * files are only opened for reading. Readers turn each conversation into the same small shape, `ImportedSession`;
 * `write.ts` stores it.
 */

export type ImportSource = 'cursor' | 'cursor-cli' | 'kiro' | 'kiro-ide' | 'claude' | 'codex' | 'hermes';
export const IMPORT_SOURCES: readonly ImportSource[] = ['cursor', 'cursor-cli', 'kiro', 'kiro-ide', 'claude', 'codex', 'hermes'];

/** One thing that happened in a conversation, in order. `ts` is filled for every step before the session is written. */
/**
 * Token counts a tool wrote itself. A field is left out when the source does not say; nothing is ever filled in with a
 * guess or a zero. `input` never includes the cache fields (a source that counts them inside the input is normalised).
 */
export interface TokenUsage {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  /** Reasoning tokens. For Codex they are already part of `output`. */
  reasoning?: number;
}

export type Step =
  | { kind: 'prompt'; ts: number | null; text: string }
  | { kind: 'reply'; ts: number | null; text: string; usage?: TokenUsage }
  /** Model thinking (Claude `thinking` blocks, Codex reasoning summaries). Only read with `--with-thinking`. */
  | { kind: 'thought'; ts: number | null; text: string }
  | { kind: 'tool'; ts: number | null; id: string; name: string; input?: unknown; output?: string; ok?: boolean; usage?: TokenUsage };

export interface ImportedSession {
  source: ImportSource;
  /** The target id the hooks use for the same tool, so a conversation both captured is found by its native id. */
  target: 'kiro' | 'cursor' | 'claude-code' | 'codex' | 'hermes';
  surface: 'ide' | 'cli';
  /** The conversation id the tool itself uses. Stable across runs, so a second import finds the first. */
  nativeId: string;
  title?: string;
  /** Folders the conversation worked in, best guess first. */
  paths: string[];
  model?: string;
  mode?: string;
  startedMs: number;
  endedMs: number;
  steps: Step[];
  /** Sub-agent run: the native id of the session that started it (same tool). Absent when the source does not name it. */
  parentNativeId?: string;
  /** Sub-agent run: its agent type, nickname or kind. Set on every sub-agent session. */
  subagentLabel?: string;
  /** Totals for the whole session, when the source holds usage. */
  usage?: TokenUsage;
  /**
   * The session is already stored: only its usage and sub-agent link are written (a session imported before usage was read).
   * `steps` are not stored.
   */
  usageOnly?: boolean;
}

/** True when a usage object holds at least one number. */
export function hasUsage(usage: TokenUsage | undefined): usage is TokenUsage {
  return usage !== undefined && Object.values(usage).some((value) => typeof value === 'number');
}

export interface SourcePaths {
  /** `~/.kiro/sessions`: `cli/<uuid>.json(l)` for kiro-cli, `<hash>/<session>/messages.jsonl` for the Kiro IDE. */
  kiroSessions: string;
  /** The older Kiro IDE chat store, `kiro.kiroagent/workspace-sessions/<base64url folder>/<uuid>.json`. */
  kiroLegacySessions: string;
  /** `~/Library/Application Support/kiro-cli/data.sqlite3` (the older kiro-cli store). */
  kiroCliDb: string;
  /** `~/.cursor/chats`: one `store.db` per Cursor CLI conversation. */
  cursorChats: string;
  /** Cursor's `globalStorage/state.vscdb`: composerData and bubbleId rows of the IDE. */
  cursorGlobalDb: string;
  /** Cursor's `workspaceStorage`: which folder each composer belongs to. */
  cursorWorkspaceStorage: string;
  /** `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`): one `<encoded cwd>/<session id>.jsonl` per Claude Code session. */
  claudeProjects: string;
  /** `~/.codex/sessions` (or `$CODEX_HOME/sessions`): `YYYY/MM/DD/rollout-<time>-<id>.jsonl` per Codex session. */
  codexSessions: string;
  /**
   * The Hermes home (`$HERMES_HOME`, else `~/.hermes`, or `%LOCALAPPDATA%\hermes` on Windows). `state.db` lives in it, and
   * each named profile has its own under `profiles/<name>/`.
   */
  hermesHome: string;
}

/**
 * Where each agent keeps its history. `home` is injectable for tests; when it is given, CLAUDE_CONFIG_DIR, CODEX_HOME and HERMES_HOME
 * are not read, so a test never sees the real machine.
 */
export function defaultSourcePaths(homeArg?: string): SourcePaths {
  const home = homeArg ?? homedir();
  const claudeDir = homeArg === undefined && process.env.CLAUDE_CONFIG_DIR ? process.env.CLAUDE_CONFIG_DIR : path.join(home, '.claude');
  const codexDir = homeArg === undefined && process.env.CODEX_HOME ? process.env.CODEX_HOME : path.join(home, '.codex');
  const hermesHome = homeArg === undefined ? hermesHomeOf() : hermesHomeOf({ home: homeArg });
  const support =
    process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support')
      : process.platform === 'win32'
        ? (process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'))
        : path.join(home, '.config');
  return {
    kiroSessions: path.join(home, '.kiro', 'sessions'),
    kiroLegacySessions: path.join(support, 'Kiro', 'User', 'globalStorage', 'kiro.kiroagent', 'workspace-sessions'),
    kiroCliDb: path.join(support, 'kiro-cli', 'data.sqlite3'),
    cursorChats: path.join(home, '.cursor', 'chats'),
    cursorGlobalDb: path.join(support, 'Cursor', 'User', 'globalStorage', 'state.vscdb'),
    cursorWorkspaceStorage: path.join(support, 'Cursor', 'User', 'workspaceStorage'),
    claudeProjects: path.join(claudeDir, 'projects'),
    codexSessions: path.join(codexDir, 'sessions'),
    hermesHome,
  };
}

export interface ReaderStats {
  /** Conversations found in the source. */
  found: number;
  /** Skipped, by reason. */
  skipped: Record<string, number>;
  /** Anything that went wrong with one conversation: the others carry on. */
  errors: string[];
}

export function newStats(): ReaderStats {
  return { found: 0, skipped: {}, errors: [] };
}

export function skip(stats: ReaderStats, reason: string): void {
  stats.skipped[reason] = (stats.skipped[reason] ?? 0) + 1;
}

export interface ReaderContext {
  paths: SourcePaths;
  /** Epoch ms: conversations that ended before it are skipped. */
  since?: number;
  /** Epoch ms used as "now" to recognise a conversation that is still running. */
  now: number;
  /** True when the importer already holds this conversation (so the reader need not parse it). Counted by the caller. */
  known(target: string, nativeId: string): boolean;
  /** True when the conversation was imported before usage was read: the reader yields it again with `usageOnly`. */
  needsUsage(target: string, nativeId: string): boolean;
  /** Import thinking and reasoning summaries as `thought` steps (`--with-thinking`). Off by default. */
  withThinking: boolean;
  /** True when the folder lies inside a registered workspace: such a folder is never treated as temporary. */
  registered(folder: string): boolean;
  stats: ReaderStats;
  temp: TempArea;
}

/** A conversation that was touched in the last ten minutes belongs to the hooks. */
export const ACTIVE_MS = 10 * 60_000;

/** Folders that only exist for a moment: probes, fixtures, the throw-away folders ACC's own extractor runs in. */
const TEMP_ROOTS = [/^\/private\/tmp(?:\/|$)/, /^\/tmp(?:\/|$)/, /^\/private\/var\/folders\//, /^\/var\/folders\//, /\/acc-memory-llm-[A-Za-z0-9]+(?:\/|$)/];

export function isTemporaryPath(folder: string | undefined): boolean {
  if (!folder) return false;
  const normal = folder.replace(/\\/g, '/');
  return TEMP_ROOTS.some((pattern) => pattern.test(normal));
}

/** Copies of SQLite files, removed when the import is over. */
export class TempArea {
  private dir: string | null = null;

  private ensure(): string {
    this.dir ??= mkdtempSync(path.join(tmpdir(), 'acc-import-'));
    return this.dir;
  }

  /** A private copy of a SQLite file with its -wal and -shm companions. A copy-on-write clone where the filesystem has one. */
  copyDb(file: string, label: string): string {
    const dir = path.join(this.ensure(), label);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, path.basename(file));
    for (const suffix of ['', '-wal', '-shm']) {
      if (!existsSync(file + suffix)) continue;
      try {
        copyFileSync(file + suffix, target + suffix, constants.COPYFILE_FICLONE);
      } catch {
        copyFileSync(file + suffix, target + suffix);
      }
    }
    return target;
  }

  discard(copy: string): void {
    try {
      rmSync(path.dirname(copy), { recursive: true, force: true });
    } catch {
      // The temp folder is removed as a whole in `close`.
    }
  }

  close(): void {
    if (this.dir) rmSync(this.dir, { recursive: true, force: true });
    this.dir = null;
  }
}

/**
 * Every step needs a time. Sources stamp only some of them (a prompt, a bubble); the others get a time spread evenly
 * between their neighbours, inside [start, end].
 */
export function fillTimes(steps: Step[], startMs: number, endMs: number): void {
  const last = Math.max(endMs, startMs);
  let i = 0;
  let before = startMs;
  while (i < steps.length) {
    if (steps[i]!.ts !== null) {
      before = steps[i]!.ts as number;
      i += 1;
      continue;
    }
    let j = i;
    while (j < steps.length && steps[j]!.ts === null) j += 1;
    const after = j < steps.length ? (steps[j]!.ts as number) : Math.max(last, before);
    const gap = (after - before) / (j - i + 1);
    for (let k = i; k < j; k += 1) steps[k]!.ts = Math.round(before + gap * (k - i + 1));
    before = steps[j - 1]!.ts as number;
    i = j;
  }
  // Keep time from running backwards when two sources of a conversation disagree.
  let floor = -Infinity;
  for (const step of steps) {
    step.ts = Math.max(step.ts as number, floor);
    floor = step.ts;
  }
}

export function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Parse JSON without throwing. */
export function parseJson<T = unknown>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function fileUriToPath(uri: string): string {
  if (!uri.startsWith('file://')) return uri;
  try {
    // fileURLToPath handles Windows drive letters (`file:///c%3A/x` -> `c:\x`), which `URL.pathname` does not.
    return fileURLToPath(uri);
  } catch {
    return uri.slice('file://'.length);
  }
}

/** The last time of a session whose reader found no end time. */
export function lastTs(steps: Step[], fallback: number): number {
  let out = fallback;
  for (const step of steps) if (step.ts !== null && step.ts > out) out = step.ts;
  return out;
}

/** Every folder of a conversation is a throw-away one and none belongs to a registered workspace. */
export function onlyTemporary(context: ReaderContext, folders: (string | undefined)[]): boolean {
  const known = folders.filter((folder): folder is string => Boolean(folder));
  return known.length > 0 && known.every((folder) => isTemporaryPath(folder) && !context.registered(folder));
}
