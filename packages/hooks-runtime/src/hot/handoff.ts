import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Session handoff on the hot path (docs/spec-handoff.md §6). The hook only reads files `acc` wrote ahead of time:
 * `<ACC_HOME>/handoff.json` (which repos inject) and `<ACC_HOME>/handoff/<workspace>/<branch>.inject.txt`. It never
 * opens SQLite, never runs git and never throws. No imports besides `node:`, because it is bundled into acc-hook.mjs.
 */

/** Most bytes the hook may print. */
export const INJECT_MAX_BYTES = 2048;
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
  const posix = value.replace(/\\/g, '/').replace(/\/+$/, '');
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
export function handoffText(home: string, root: string | undefined, now: number, max = INJECT_MAX_BYTES): string {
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

/**
 * What the hook prints to inject a handoff. kiro-cli `agentSpawn` and the Kiro IDE `SessionStart` take plain stdout;
 * Cursor `sessionStart` takes `{"additional_context": "..."}` (CLI; IDE stores it racy/fire-and-forget on composer
 * create). Cursor IDE attaches context on turn 1 via `beforeSubmitPrompt` → `{"continue":true,"additional_context":"..."}`.
 * Only `beforeSubmitPrompt` claims `inject-seen`, so a prior `sessionStart` cannot suppress the IDE path. Empty string
 * means "print nothing special" (caller falls back to `stdoutFor`).
 */
export function handoffStdout(target: string, native: string, home: string, root: string | undefined, now: number, conversationId?: string | null): string {
  const kiroStart = target === 'kiro' && (native === 'agentSpawn' || native === 'SessionStart');
  const cursorStart = target === 'cursor' && native === 'sessionStart';
  const cursorPrompt = target === 'cursor' && native === 'beforeSubmitPrompt';
  if (!kiroStart && !cursorStart && !cursorPrompt) return '';
  // beforeSubmitPrompt runs on every turn: without a conversation id we cannot guard "once", so skip.
  if (cursorPrompt && !conversationId) return '';
  // sessionStart must not claim. If beforeSubmitPrompt already claimed, skip to avoid a second copy.
  if (cursorStart && hasInjectClaim(home, conversationId)) return '';
  let max = INJECT_MAX_BYTES;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const text = handoffText(home, root, now, max);
    if (!text) return '';
    const out = cursorPrompt
      ? `${JSON.stringify({ continue: true, additional_context: text })}\n`
      : cursorStart
        ? `${JSON.stringify({ additional_context: text })}\n`
        : text;
    const size = Buffer.byteLength(out);
    // JSON escapes (newlines, quotes) add bytes: shrink the text until the whole output fits.
    if (size <= INJECT_MAX_BYTES) {
      // Claim only on the IDE turn-1 path. sessionStart stays unclaimed so it cannot block beforeSubmitPrompt.
      if (cursorPrompt && !claimInject(home, conversationId)) return '';
      return out;
    }
    max -= size - INJECT_MAX_BYTES + 8;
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
