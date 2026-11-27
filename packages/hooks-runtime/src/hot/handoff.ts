import { readFileSync, statSync } from 'node:fs';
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
/** First line of an inject file: `# acc-handoff updated=<ISO>`. The hook checks the age from it and does not print it. */
export const INJECT_HEADER = /^# acc-handoff updated=(\S+)\n/;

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

interface InjectRoot {
  root: string;
  id: string;
}

function readInjectRoots(home: string): InjectRoot[] {
  try {
    const parsed = JSON.parse(readFileSync(path.join(home, 'handoff.json'), 'utf8')) as { roots?: unknown };
    if (!Array.isArray(parsed.roots)) return [];
    const out: InjectRoot[] = [];
    for (const item of parsed.roots) {
      const entry = item as { root?: unknown; id?: unknown; inject?: unknown };
      if (typeof entry.root === 'string' && typeof entry.id === 'string' && entry.inject === true) out.push({ root: entry.root, id: entry.id });
    }
    return out;
  } catch {
    return [];
  }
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
    const target = foldRoot(root);
    const match = readInjectRoots(home)
      .filter((item) => {
        const base = foldRoot(item.root);
        return base.length > 0 && (target === base || target.startsWith(`${base}/`));
      })
      .sort((a, b) => b.root.length - a.root.length)[0];
    if (!match) return '';
    const branch = gitHeadBranch(match.root);
    if (!branch) return '';
    const raw = readFileSync(path.join(home, 'handoff', match.id.replace(/[^\w.-]/g, '_'), `${branchSlug(branch)}.inject.txt`), 'utf8');
    const header = INJECT_HEADER.exec(raw);
    if (!header) return '';
    const updated = Date.parse(header[1] ?? '');
    if (!Number.isFinite(updated) || now - updated > INJECT_MAX_AGE_MS) return '';
    const body = raw.slice(header[0].length).trim();
    return body ? cutBytes(`${body}\n`, max) : '';
  } catch {
    return '';
  }
}

/**
 * What the hook prints at session start. kiro-cli `agentSpawn` and the Kiro IDE `SessionStart` take plain stdout;
 * Cursor `sessionStart` takes `{"additional_context": "..."}`. Empty string means "print nothing special".
 */
export function handoffStdout(target: string, native: string, home: string, root: string | undefined, now: number): string {
  const kiroStart = target === 'kiro' && (native === 'agentSpawn' || native === 'SessionStart');
  const cursorStart = target === 'cursor' && native === 'sessionStart';
  if (!kiroStart && !cursorStart) return '';
  let max = INJECT_MAX_BYTES;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const text = handoffText(home, root, now, max);
    if (!text) return '';
    const out = cursorStart ? `${JSON.stringify({ additional_context: text })}\n` : text;
    const size = Buffer.byteLength(out);
    // JSON escapes (newlines, quotes) add bytes: shrink the text until the whole output fits.
    if (size <= INJECT_MAX_BYTES) return out;
    max -= size - INJECT_MAX_BYTES + 8;
  }
  return '';
}
