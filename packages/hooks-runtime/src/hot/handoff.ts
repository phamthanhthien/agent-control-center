import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Session handoff on the hot path. The hook only reads files `acc` wrote ahead of time:
 * `<ACC_HOME>/handoff.json` (which repos inject) and `<ACC_HOME>/handoff/<workspace>/<branch>.inject.txt`. It never
 * opens SQLite, never runs git and never throws. No imports besides `node:`, because it is bundled into acc-hook.mjs.
 */

/** Most bytes the hook may print in total: handoff, project profile and memory. */
export const INJECT_MAX_BYTES = 4096;
/** Budget split of the printed block. A part over its share is cut from its end; the total is cut from the memory end first. */
export const HANDOFF_MAX_BYTES = 2048;
export const PROFILE_MAX_BYTES = 512;
export const MEMORY_MAX_BYTES = 1536;
/** Most memories in one block. */
export const MEMORY_MAX_ITEMS = 8;
/** Header lines that start the profile and the memory part of a memory inject file. */
export const PROFILE_HEADER = '[ACC profile';
export const MEMORY_HEADER = '[ACC memory';
/** A handoff older than this is not injected. */
export const INJECT_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** First line of an inject file: `# acc-handoff updated=<ISO> status=<status> last=<ISO>`. The hook reads the age and status from it and does not print it. */
export const INJECT_HEADER = /^# acc-handoff updated=(\S+)(?: status=(\S+))?(?: last=(\S+))?\n/;
/** A turn that started and has been quiet this long was cut off. The same rule as the database side. */
export const INTERRUPT_AFTER_MS = 10 * 60_000;
/** A tick that wrote its lock longer ago than this is taken for dead. */
export const TICK_STALE_MS = 120_000;
export const TICK_EVENTS: Record<string, readonly string[]> = {
  kiro: ['stop', 'Stop', 'SessionEnd', 'agentSpawn', 'SessionStart'],
  cursor: ['stop', 'sessionEnd', 'sessionStart'],
};

/** File name for a branch. The same rule is used when `acc` writes the mirror. */
export function branchSlug(branch: string): string {
  const slug = branch
    .replace(/[\\/]+/g, '__')
    .replace(/[^\w.@-]/g, '_')
    .replace(/^\.+/, '_')
    .slice(0, 120);
  return slug.length > 0 ? slug : '_';
}

function foldRoot(value: string): string {
  let end = value.length;
  const posix = value.replace(/\\/g, '/');
  while (end > 0 && posix.charCodeAt(end - 1) === 47) end -= 1;
  return fold(posix.slice(0, end));
}

function fold(posix: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? posix.toLowerCase() : posix;
}

interface HandoffRoot {
  root: string;
  id: string;
  inject: boolean;
}

interface HandoffConfig {
  roots: HandoffRoot[];
  /** Path of acc's CLI entry (`acc.js`); the hook runs it with its own node. Written by acc. */
  tick: string | null;
}

/** `handoff.json`: the repos with handoff on (and whether they inject), and the command that refreshes handoffs. Missing or broken means off. */
function readConfig(home: string): HandoffConfig {
  try {
    const parsed = JSON.parse(readFileSync(path.join(home, 'handoff.json'), 'utf8')) as { roots?: unknown; tick?: unknown };
    const roots: HandoffRoot[] = [];
    if (Array.isArray(parsed.roots)) {
      for (const item of parsed.roots) {
        const entry = item as { root?: unknown; id?: unknown; inject?: unknown };
        if (typeof entry.root === 'string' && typeof entry.id === 'string') roots.push({ root: entry.root, id: entry.id, inject: entry.inject === true });
      }
    }
    const tick = typeof parsed.tick === 'string' && parsed.tick.length > 0 ? parsed.tick : null;
    return { roots, tick };
  } catch {
    return { roots: [], tick: null };
  }
}

function matchRoot(roots: HandoffRoot[], root: string): HandoffRoot | undefined {
  const target = foldRoot(root);
  return roots
    .filter((item) => {
      const base = foldRoot(item.root);
      return base.length > 0 && (target === base || target.startsWith(`${base}/`));
    })
    .sort((a, b) => b.root.length - a.root.length)[0];
}

function gitHeadBranch(root: string): string | null {
  try {
    const dotGit = path.join(root, '.git');
    let gitDir = dotGit;
    if (!statSync(dotGit).isDirectory()) {
      const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
      if (!match?.[1]) return null;
      gitDir = path.resolve(root, match[1].trim());
    }
    const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    return head.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : null;
  } catch {
    return null;
  }
}

/** Cut to `max` bytes without splitting a character, and mark the cut. */
export function cutBytes(text: string, max: number): string {
  if (Buffer.byteLength(text) <= max) return text;
  const head = Buffer.from(text)
    .subarray(0, Math.max(0, max - 3))
    .toString('utf8')
    .replace(/\uFFFD+$/, '');
  return `${head}...`;
}

/**
 * Text to print for a session start, or '' when nothing applies: no registered repo with injection on, no branch, no
 * file, or a handoff older than 7 days. Never longer than INJECT_MAX_BYTES.
 */
export function handoffText(home: string, root: string | undefined, now: number, max = HANDOFF_MAX_BYTES): string {
  try {
    if (!root) return '';
    const match = matchRoot(
      readConfig(home).roots.filter((item) => item.inject),
      root
    );
    if (!match) return '';
    const branch = gitHeadBranch(match.root);
    if (!branch) return '';
    const raw = readFileSync(path.join(home, 'handoff', match.id.replace(/[^\w.-]/g, '_'), `${branchSlug(branch)}.inject.txt`), 'utf8');
    const header = INJECT_HEADER.exec(raw);
    if (!header) return '';
    const updated = Date.parse(header[1] ?? '');
    if (!Number.isFinite(updated) || now - updated > INJECT_MAX_AGE_MS) return '';
    let body = raw.slice(header[0].length).trim();
    // The file was written when the turn was last seen running. If it has been quiet since, the session was cut off.
    const last = Date.parse(header[3] ?? '');
    if (header[2] === 'running' && Number.isFinite(last) && now - last > INTERRUPT_AFTER_MS)
      body = body.replace(/^Trạng thái: đang chạy/m, 'Trạng thái: bị ngắt giữa lượt (không có hoạt động từ lúc đó)');
    return body ? cutBytes(`${body}\n`, max) : '';
  } catch {
    return '';
  }
}

function injectSeenPath(home: string, conversationId: string): string {
  const safe = conversationId.replace(/[^\w.-]/g, '_').slice(0, 120) || '_';
  return path.join(home, 'inject-seen', safe);
}

/** True when `beforeSubmitPrompt` already claimed this conversation (file exists). */
export function hasInjectClaim(home: string, conversationId: string | null | undefined): boolean {
  if (!conversationId) return false;
  try {
    return existsSync(injectSeenPath(home, conversationId));
  } catch {
    return false;
  }
}

/**
 * Mark a Cursor conversation as already injected by `beforeSubmitPrompt`. Returns true on the first claim.
 * Missing id → allow (only `sessionStart` without an id still fires once per process).
 */
export function claimInject(home: string, conversationId: string | null | undefined): boolean {
  if (!conversationId) return true;
  try {
    const file = injectSeenPath(home, conversationId);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${Date.now()}\n`, { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

/** First line of a memory inject file: `# acc-memory updated=<ISO>`. Not printed. */
export const MEMORY_FILE_HEADER = /^# acc-memory updated=(\S+)\n/;

interface MemoryRoot {
  root: string;
  id: string;
}

/** `memory.json`: the repos whose memory block the hook may print. Written by acc, so the hook never opens SQLite. Missing or broken means off. */
function readMemoryRoots(home: string): MemoryRoot[] {
  try {
    const parsed = JSON.parse(readFileSync(path.join(home, 'memory.json'), 'utf8')) as { roots?: unknown };
    const roots: MemoryRoot[] = [];
    if (Array.isArray(parsed.roots)) {
      for (const item of parsed.roots) {
        const entry = item as { root?: unknown; id?: unknown };
        if (typeof entry.root === 'string' && typeof entry.id === 'string') roots.push({ root: entry.root, id: entry.id });
      }
    }
    return roots;
  } catch {
    return [];
  }
}

/** Directory and file of a precomputed memory block: one file per branch, `_` for a branch with no handoff. */
export function memoryInjectFile(home: string, workspaceId: string, branch: string | null): string {
  return path.join(home, 'memory-inject', workspaceId.replace(/[^\w.-]/g, '_'), `${branch ? branchSlug(branch) : '_'}.txt`);
}

/** Split a memory inject file body into its profile and memory parts. */
export function splitMemoryFile(raw: string): { profile: string; memory: string } {
  const header = MEMORY_FILE_HEADER.exec(raw);
  const body = (header ? raw.slice(header[0].length) : raw).trim();
  const at = body.indexOf(MEMORY_HEADER);
  const profile = (at === -1 ? body : body.slice(0, at)).trim();
  const memory = at === -1 ? '' : body.slice(at).trim();
  return { profile: profile.startsWith(PROFILE_HEADER) ? profile : '', memory };
}

/** Ids of the memories a printed memory part names: the 12-character prefixes in `[mem:...]`, in the order they appear. */
export function memoryIdsIn(text: string): string[] {
  return [...text.matchAll(/\[mem:([0-9A-Za-z]{6,26})\]/g)].map((match) => match[1] ?? '');
}

/**
 * Profile and memory parts for a session start, or empty strings: the repo has no memory block on, no file, or the file is
 * unreadable. Reads two small files and `.git/HEAD`; no SQLite, no search.
 */
export function memoryParts(home: string, root: string | undefined): { profile: string; memory: string } {
  const none = { profile: '', memory: '' };
  try {
    if (!root) return none;
    const target = foldRoot(root);
    const match = readMemoryRoots(home)
      .filter((item) => {
        const base = foldRoot(item.root);
        return base.length > 0 && (target === base || target.startsWith(`${base}/`));
      })
      .sort((a, b) => b.root.length - a.root.length)[0];
    if (!match) return none;
    const branch = gitHeadBranch(match.root);
    for (const candidate of branch ? [branch, null] : [null]) {
      try {
        const parts = splitMemoryFile(readFileSync(memoryInjectFile(home, match.id, candidate), 'utf8'));
        if (parts.profile || parts.memory) {
          return { profile: cutBytes(parts.profile, PROFILE_MAX_BYTES), memory: cutBytes(parts.memory, MEMORY_MAX_BYTES) };
        }
      } catch {
        // No file for this branch: try the repo default.
      }
    }
    return none;
  } catch {
    return none;
  }
}

/** Where the hook leaves a note of what it injected, so `acc` can fill the recall log later. */
export function recallSpoolFile(home: string, now: number, pid: number): string {
  return path.join(home, 'recall-spool', `${new Date(now).toISOString().slice(0, 10).replace(/-/g, '')}-${pid}.ndjson`);
}

/** Append one line `{ts,target,sessionKey,root,path,ids}`. Never throws; a missing note only means one recall is not logged. */
export function noteRecall(
  home: string,
  note: { target: string; sessionKey?: string | null; root?: string; path: 'hook-start' | 'hook-prompt'; ids: string[] },
  now: number
): void {
  if (note.ids.length === 0) return;
  try {
    const file = recallSpoolFile(home, now, process.pid);
    const line = `${JSON.stringify({ ts: now, target: note.target, sessionKey: note.sessionKey ?? null, root: note.root ?? null, path: note.path, ids: note.ids })}\n`;
    try {
      appendFileSync(file, line, { mode: 0o600 });
    } catch {
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      appendFileSync(file, line, { mode: 0o600 });
    }
  } catch {
    // Best effort.
  }
}

/** Cut a text to `max` bytes at a line end, so a memory line is never half printed. */
function cutLines(text: string, max: number): string {
  if (Buffer.byteLength(text) <= max) return text;
  const lines = text.split('\n');
  while (lines.length > 1 && Buffer.byteLength(lines.join('\n')) > max) lines.pop();
  return cutBytes(lines.join('\n'), max);
}

/**
 * What the hook prints to inject a handoff, the project profile and the memory block. kiro-cli `agentSpawn` and the Kiro IDE
 * `SessionStart` take plain stdout; Cursor `sessionStart` takes `{"additional_context": "..."}` (CLI; IDE stores it
 * racy/fire-and-forget on composer create). Cursor IDE attaches context on turn 1 via `beforeSubmitPrompt` →
 * `{"continue":true,"additional_context":"..."}`. Only `beforeSubmitPrompt` claims `inject-seen`, so a prior `sessionStart`
 * cannot suppress the IDE path. Empty string means "print nothing special" (caller falls back to `stdoutFor`).
 *
 * The whole output stays within INJECT_MAX_BYTES (JSON escapes included): handoff 2 KB, profile 0.5 KB, memory 1.5 KB; when it
 * is still too long the memory is cut first, then the profile, then the handoff.
 */
export function handoffStdout(
  target: string,
  native: string,
  home: string,
  root: string | undefined,
  now: number,
  conversationId?: string | null,
  note = ''
): string {
  const kiroStart = target === 'kiro' && (native === 'agentSpawn' || native === 'SessionStart');
  const cursorStart = target === 'cursor' && native === 'sessionStart';
  const cursorPrompt = target === 'cursor' && native === 'beforeSubmitPrompt';
  if (!kiroStart && !cursorStart && !cursorPrompt) return '';
  // beforeSubmitPrompt runs on every turn: without a conversation id we cannot guard "once", so skip.
  if (cursorPrompt && !conversationId) return '';
  // Later turns of a claimed conversation print nothing, and read nothing.
  if (cursorPrompt && hasInjectClaim(home, conversationId)) return '';
  // sessionStart must not claim. If beforeSubmitPrompt already claimed, skip to avoid a second copy.
  if (cursorStart && hasInjectClaim(home, conversationId)) return '';
  // One byte less: the printed output ends with a newline, and a handoff alone has always stayed within 2 KB.
  // `note` is the one-line MCP self-repair message (hot/mcpRepair.ts); it rides in front of the handoff.
  const handoff = [note, handoffText(home, root, now, HANDOFF_MAX_BYTES - 1).trimEnd()].filter(Boolean).join('\n');
  const parts = memoryParts(home, root);
  const sections = [handoff, parts.profile, parts.memory];
  if (sections.every((section) => !section)) return '';
  const wrap = (text: string): string =>
    cursorPrompt
      ? `${JSON.stringify({ continue: true, additional_context: text })}\n`
      : cursorStart
        ? `${JSON.stringify({ additional_context: text })}\n`
        : `${text}\n`;
  const budgets = [HANDOFF_MAX_BYTES, PROFILE_MAX_BYTES, MEMORY_MAX_BYTES];
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const text = sections.filter(Boolean).join('\n\n');
    const out = wrap(text);
    const size = Buffer.byteLength(out);
    if (size <= INJECT_MAX_BYTES) {
      // Claim only on the IDE turn-1 path. sessionStart stays unclaimed so it cannot block beforeSubmitPrompt.
      if (cursorPrompt && !claimInject(home, conversationId)) return '';
      const kind = cursorPrompt ? 'hook-prompt' : 'hook-start';
      noteRecall(home, { target, sessionKey: conversationId, root, path: kind, ids: memoryIdsIn(sections[2] ?? '') }, now);
      return out;
    }
    // Too long (JSON escapes add bytes): shrink the last part that still has content, memory first.
    let over = size - INJECT_MAX_BYTES + 8;
    for (let index = sections.length - 1; index >= 0 && over > 0; index -= 1) {
      const section = sections[index] ?? '';
      if (!section) continue;
      const have = Buffer.byteLength(section);
      const next = Math.max(0, Math.min(budgets[index] ?? have, have - over));
      sections[index] = next > 0 ? (index === 0 ? cutBytes(section, next) : cutLines(section, next)) : '';
      over -= have - Buffer.byteLength(sections[index] ?? '');
    }
  }
  return '';
}

/**
 * After a turn, a session end or a session start, ask `acc handoff tick` to ingest what the hooks spooled and recompute the
 * handoff, so it is current without the dashboard and without a background service. The hook only marks the spool dirty and
 * starts at most one detached process; the tick loops until nothing new arrived. Never throws, never waits.
 */
export function requestTick(target: string, native: string, home: string, root: string | undefined, now: number): void {
  try {
    if (!root || !(TICK_EVENTS[target] ?? []).includes(native)) return;
    const config = readConfig(home);
    if (!config.tick || !matchRoot(config.roots, root)) return;
    writeFileSync(path.join(home, 'tick.dirty'), String(now));
    try {
      if (now - statSync(path.join(home, 'tick.run')).mtimeMs < TICK_STALE_MS) return;
    } catch {
      // No tick is running.
    }
    const child = spawn(process.execPath, [config.tick, 'handoff', 'tick'], { detached: true, stdio: 'ignore', env: { ...process.env, ACC_HOME: home } });
    child.on('error', () => rmSync(path.join(home, 'tick.run'), { force: true }));
    child.unref();
  } catch {
    // The hook must not fail the agent.
  }
}
