/**
 * Secret redaction for session content (spec-phase1 §8.4, owner decision 3 of 26/11/2026).
 *
 * Everything that may be written to the content spool or to `~/.acc/content/` passes through here first. This module
 * has no imports on purpose: it is bundled into the hot path (`acc-hook.mjs`) and reused by ingest.
 *
 * PRIVACY: content stays on this machine. No code path may send it anywhere (spec-phase1 §8.5). Team Center sync
 * (Phase 2) must exclude it.
 */

export const REDACTED = '[REDACTED';

/** Longest single text field kept, in characters. The rest is cut and the cut is marked. */
export const MAX_FIELD_CHARS = 48_000;

interface Pattern {
  kind: string;
  re: RegExp;
  /** Keep part of the match (for example the key name of `password=...`). Receives the replacement tag. */
  replace?: (match: string, ...groups: string[]) => string;
}

const tag = (kind: string): string => `${REDACTED}:${kind}]`;

const PATTERNS: Pattern[] = [
  { kind: 'private-key', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g },
  { kind: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { kind: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { kind: 'npm-token', re: /\bnpm_[A-Za-z0-9]{20,}/g },
  { kind: 'aws-key', re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[A-Z0-9]{16}\b/g },
  { kind: 'gcp-key', re: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { kind: 'gcp-oauth', re: /\bya29\.[0-9A-Za-z_-]{20,}/g },
  { kind: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { kind: 'stripe-key', re: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { kind: 'api-key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g },
  { kind: 'bearer', re: /\b(Bearer|Basic)(\s+)[A-Za-z0-9._~+/=-]{12,}/gi, replace: (_m, scheme = '', space = ' ') => `${scheme}${space}${tag('bearer')}` },
  // `scheme://user:password@host`: keep the user and host, drop the password.
  {
    kind: 'connection-string',
    re: /\b([a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/'"]+:)([^\s@/'"]+)@/gi,
    replace: (_m, head = '') => `${head}${tag('connection-string')}@`,
  },
  // Header lines such as `x-hasura-admin-secret: ...`, `Authorization: ...`, `Cookie: ...`.
  {
    kind: 'header',
    re: /\b((?:x-[\w-]*(?:secret|token|key|auth)[\w-]*|authorization|proxy-authorization|cookie|set-cookie))(\s*[:=]\s*)(?!\[REDACTED)[^\r\n]{4,}/gi,
    replace: (_m, name = '', sep = ': ') => `${name}${sep}${tag('header')}`,
  },
];

// `password=hunter2`, `"token": "abc"`, `export API_KEY=...`. `=` redacts any value; `:` needs a quoted value or one that
// looks like a secret (digit or symbol, 8+ chars) so TypeScript types such as `token: string` survive.
const KEY_WORDS = '(?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?key|credential)';
const ASSIGN_EQ = new RegExp(`(\\b[\\w.-]*${KEY_WORDS}[\\w.-]*["']?(\\s*)(?<![=!<>])=(?!=)\\s*)("[^"\\n]*"|'[^'\\n]*'|[^\\s"'&;,)}\\]]+)`, 'gi');
/** `const passwordField = form.password`: spaced `=` with a plain code expression on the right is code, not a secret. */
const CODE_VALUE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\(.*)?;?$/;
const ASSIGN_COLON = new RegExp(
  `(["']?\\b[\\w.-]*${KEY_WORDS}[\\w.-]*["']?\\s*:\\s*)("[^"\\n]*"|'[^'\\n]*'|(?=[^\\s"'\\[{]*[\\d_/+=@!#$%^&*-])[^\\s"',;)}\\]]{8,})`,
  'gi'
);

function valueIsAlreadyRedacted(value: string): boolean {
  return value.includes(REDACTED);
}

function emptyValue(value: string): boolean {
  const bare = value.replace(/^["']|["']$/g, '');
  return bare.length === 0 || /^(true|false|null|undefined|none|\$\{?\w+\}?|<[^>]*>|\*+)$/i.test(bare);
}

/** Replace every secret-looking span in `text`. Pure, idempotent. */
export function redactText(text: string): string {
  if (!text) return text;
  let out = text;
  for (const pattern of PATTERNS) {
    const replacement = pattern.replace;
    out = replacement ? out.replace(pattern.re, replacement) : out.replace(pattern.re, tag(pattern.kind));
  }
  out = out.replace(ASSIGN_EQ, (match: string, head: string, space: string, value: string) =>
    valueIsAlreadyRedacted(value) || emptyValue(value) || (space.length > 0 && CODE_VALUE.test(value)) ? match : `${head}${tag('assignment')}`
  );
  out = out.replace(ASSIGN_COLON, (match: string, head: string, value: string) =>
    valueIsAlreadyRedacted(value) || emptyValue(value) ? match : `${head}${tag('assignment')}`
  );
  return out;
}

/** Cut a string to `max` characters and say how much was dropped. */
export function capText(text: string, max = MAX_FIELD_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n[truncated ${text.length - max} characters]`;
}

const SECRET_KEY = /(?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|authorization|credential|cookie)/i;

/**
 * Deep copy of a tool payload with every string redacted and capped. Values under secret-looking keys are replaced
 * whole. Depth and breadth are bounded so a hostile payload cannot stall the hook.
 */
export function redactValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return capText(redactText(value));
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 7) return '[max depth]';
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => redactValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (count >= 100) break;
    count += 1;
    out[key] = typeof item === 'string' && SECRET_KEY.test(key) && item.length > 0 ? tag('key') : redactValue(item, depth + 1);
  }
  return out;
}

/** A tool payload as redacted JSON text, capped. */
export function redactJson(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return capText(redactText(value));
  try {
    return capText(JSON.stringify(redactValue(value), null, 1));
  } catch {
    return undefined;
  }
}

const SENSITIVE_BASENAME = /^(?:\.env(?:\.[\w.-]*)?|\.npmrc|\.netrc|\.pgpass|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials(?:\.json)?)$/i;
const SENSITIVE_DIR = /(?:^|[\\/])\.(?:ssh|aws|gnupg)(?:[\\/]|$)/;

/** `.env*`, `.npmrc`, anything under `.ssh`, `.aws`, `.gnupg`. Content of these files is never stored. */
export function isSensitivePath(file: unknown): boolean {
  if (typeof file !== 'string' || file.length === 0) return false;
  const normal = file.replace(/\\/g, '/');
  const base = normal.slice(normal.lastIndexOf('/') + 1);
  return SENSITIVE_BASENAME.test(base) || SENSITIVE_DIR.test(normal) || /^~\/\.(?:ssh|aws|gnupg)(?:\/|$)/.test(normal);
}

const SENSITIVE_IN_COMMAND =
  /(?:^|[\s"'=:(<>|;&])(?:[\w./~-]*\/)?\.env(?:\.[\w.-]+)?(?=$|[\s"'|;&)<>])|(?:^|[\s"'=:/~])\.(?:ssh|aws|gnupg)(?:\/|\b)|\bid_(?:rsa|dsa|ecdsa|ed25519)\b/;

/** A shell command that names a sensitive file. Its output is not stored. */
export function commandTouchesSensitive(command: unknown): boolean {
  return typeof command === 'string' && SENSITIVE_IN_COMMAND.test(command);
}

/** Every path-like string in a tool input (`path`, `file_path`, `operations[].path`, ...). */
export function inputPaths(input: unknown, depth = 0): string[] {
  if (depth > 4 || input === null || typeof input !== 'object') return [];
  if (Array.isArray(input)) return input.slice(0, 50).flatMap((item) => inputPaths(item, depth + 1));
  const found: string[] = [];
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (typeof value === 'string' && /^(?:path|file|file_path|filePath|notebook_path|target_file|paths?)$/.test(key)) found.push(value);
    else if (typeof value === 'object') found.push(...inputPaths(value, depth + 1));
  }
  return found;
}

export const REDACTED_FILE_NOTE = '[redacted: sensitive file, content not stored]';
