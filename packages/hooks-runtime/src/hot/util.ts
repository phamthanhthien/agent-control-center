import type { ToolCategory } from '@acc/core';

export type Json = Record<string, unknown>;
export type ShellMode = 'off' | 'program' | 'program+sub';

export function isObj(value: unknown): value is Json {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function rec(value: unknown): Json {
  return isObj(value) ? value : {};
}

/** A non-empty string, cut to `max` characters. */
export function str(value: unknown, max = 200): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, max) : undefined;
}

export function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined;
}

/** Names of tools, servers and similar identifiers. Anything outside a plain-word charset is dropped. */
export function ident(value: unknown, max = 80): string | undefined {
  const text = str(value, max);
  return text !== undefined && /^[\w:.@/-]+$/.test(text) ? text : undefined;
}

export function toPosix(value: string): string {
  return value.replace(/\\/g, '/');
}

function caseFold(value: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? value.toLowerCase() : value;
}

/** Workspace-relative POSIX path. Outside the workspace becomes `<outside>/<sha256 8>`. */
export function relPath(root: string | undefined, file: string): string {
  const full = toPosix(file).replace(/\/+$/, '');
  const base = root ? toPosix(root).replace(/\/+$/, '') : '';
  if (base && (caseFold(full) === caseFold(base) || caseFold(full).startsWith(`${caseFold(base)}/`))) {
    return (full.slice(base.length + 1) || '.').slice(0, 400);
  }
  const absolute = /^([a-zA-Z]:)?\//.test(full);
  const relative = full.replace(/^\.\//, '');
  if (!absolute && !relative.startsWith('../') && relative !== '..') return relative.slice(0, 400);
  // Loaded on demand: most events never leave the workspace, and crypto costs startup time.
  const crypto = process.getBuiltinModule('node:crypto');
  return `<outside>/${crypto.createHash('sha256').update(file).digest('hex').slice(0, 8)}`;
}

/** Number of lines in a block of text, counted in memory and then forgotten. */
export function countLines(text: unknown): number {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let lines = 0;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) lines += 1;
  return text.endsWith('\n') ? lines : lines + 1;
}

const SUBCOMMANDS: Record<string, string[]> = {
  git: [
    'add',
    'branch',
    'checkout',
    'cherry-pick',
    'clone',
    'commit',
    'diff',
    'fetch',
    'log',
    'merge',
    'pull',
    'push',
    'rebase',
    'reset',
    'restore',
    'show',
    'stash',
    'status',
    'switch',
    'tag',
    'worktree',
  ],
  pnpm: ['add', 'build', 'dev', 'dlx', 'exec', 'format', 'install', 'lint', 'remove', 'run', 'start', 'test', 'typecheck', 'update'],
  npm: ['ci', 'install', 'run', 'start', 'test'],
  yarn: ['add', 'build', 'dev', 'install', 'lint', 'run', 'start', 'test'],
  npx: [],
  turbo: ['build', 'dev', 'lint', 'run', 'test', 'typecheck'],
  acc: ['doctor', 'hooks', 'init', 'lint', 'mcp', 'restore', 'sessions', 'status', 'sync', 'workflow'],
  specify: ['check', 'init'],
  node: [],
};

/** Program name plus an allowlisted subcommand. Arguments are never read past the second token. */
export function parseShell(command: unknown, mode: ShellMode): { program: string; sub?: string } | undefined {
  if (mode === 'off' || typeof command !== 'string') return undefined;
  const tokens = command.trim().slice(0, 2000).split(/\s+/);
  let index = 0;
  while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index] ?? '')) index += 1;
  const first = (tokens[index] ?? '').replace(/^["'`]+|["'`]+$/g, '');
  const program = (first.split(/[\\/]/).pop() ?? '').replace(/\.(exe|cmd|bat|ps1)$/i, '');
  if (!/^[A-Za-z0-9._+-]{1,40}$/.test(program)) return { program: 'unknown' };
  if (mode === 'program') return { program };
  const next = tokens[index + 1] ?? '';
  const allowed = SUBCOMMANDS[program];
  if (allowed && !next.startsWith('-') && allowed.includes(next)) return { program, sub: next };
  return { program };
}

/** Split `a && b | c; d` into its segments, ignoring operators inside quotes. At most 12 segments. */
export function splitCommandChain(command: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote = '';
  const text = command.slice(0, 4000);
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (quote) {
      if (ch === '\\' && quote === '"') {
        current += ch + text.charAt(i + 1);
        i += 1;
        continue;
      }
      if (ch === quote) quote = '';
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      current += ch;
    } else if (ch === '&' || ch === '|' || ch === ';' || ch === '\n') {
      if ((ch === '&' || ch === '|') && text.charAt(i + 1) === ch) i += 1;
      else if (ch === '&' && (text.charAt(i - 1) === '>' || text.charAt(i + 1) === '>')) {
        current += ch;
        continue;
      }
      parts.push(current);
      current = '';
    } else current += ch;
  }
  parts.push(current);
  return parts
    .map((part) =>
      part
        .trim()
        .replace(/^[({]+\s*/, '')
        .replace(/\s*[)}]+$/, '')
    )
    .filter((part) => part.length > 0)
    .slice(0, 12);
}

/** One entry per command of a chain: `cd /tmp && pnpm test | tee out` gives cd, pnpm test, tee. */
export function parseShells(command: unknown, mode: ShellMode): { program: string; sub?: string }[] {
  if (mode === 'off' || typeof command !== 'string') return [];
  const all = splitCommandChain(command)
    .map((part) => parseShell(part, mode))
    .filter((item): item is { program: string; sub?: string } => item !== undefined);
  const known = all.filter((item) => item.program !== 'unknown');
  return known.length > 0 ? known : all.slice(0, 1);
}

const CATEGORIES: Record<string, ToolCategory> = {};
const GROUPS: Record<ToolCategory, string[]> = {
  shell: ['bash', 'executebash', 'shell', 'powershell', 'runterminalcmd', 'terminal', 'executepowershell'],
  read: ['read', 'readfile', 'fsread', 'view', 'notebookread', 'readcode', 'readmultiplefiles', 'getdiagnostics'],
  write: [
    'write',
    'edit',
    'multiedit',
    'notebookedit',
    'delete',
    'strreplace',
    'fswrite',
    'applypatch',
    'fsappend',
    'deletefile',
    'create',
    'newfile',
    'editfile',
  ],
  search: ['grep', 'glob', 'ls', 'semanticsearch', 'codebasesearch', 'grepsearch', 'filesearch', 'listdirectory', 'search', 'codesearch', 'ripgrep'],
  web: ['websearch', 'webfetch'],
  task: ['task', 'agent', 'todowrite', 'todolist', 'subagent', 'usesubagent'],
  mcp: [],
  other: [],
};
for (const [category, names] of Object.entries(GROUPS) as [ToolCategory, string[]][]) for (const name of names) CATEGORIES[name] = category;

export function categoryOf(name: string): ToolCategory {
  if (/^(mcp__|mcp_|MCP:)/.test(name)) return 'mcp';
  return CATEGORIES[name.toLowerCase().replace(/[_\-\s]/g, '')] ?? 'other';
}

/** Key names of an argument object, never the values. Accepts an object or a JSON string. */
export function argKeys(input: unknown): string[] | undefined {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!isObj(value)) return undefined;
  return Object.keys(value)
    .filter((key) => /^[\w.-]{1,40}$/.test(key))
    .slice(0, 20);
}

/** Top-level key names only, for probe mode. */
export function probeKeysOf(payload: unknown): string[] | undefined {
  if (!isObj(payload)) return undefined;
  const keys = Object.keys(payload)
    .filter((key) => /^[\w.-]{1,40}$/.test(key))
    .slice(0, 60);
  for (const nested of ['tool_input', 'tool_response']) {
    const inner = payload[nested];
    if (isObj(inner)) for (const key of Object.keys(inner)) if (/^[\w.-]{1,40}$/.test(key)) keys.push(`${nested}.${key}`);
  }
  return keys.slice(0, 100).sort();
}
