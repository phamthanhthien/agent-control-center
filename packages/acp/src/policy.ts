import path from 'node:path';
import { isInside } from './pathGuard.js';

/** What the user answers on a permission card. Maps onto the options the agent sent, whatever their ids are. */
export type Decision = 'allow_once' | 'allow_session' | 'reject';

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

/** What the policy knows about the tool call that asks. Kiro sends no `kind` with the request, so the host fills it from the tool call it saw before. */
export interface ToolInfo {
  kind?: string | null;
  title?: string | null;
  /** Paths the call touches, from `locations` and the raw input. Relative paths are taken from the session folder. */
  paths: string[];
  /** The command line of an `execute` call. */
  command?: string | null;
}

/** `deny` is only given by a read-only policy: the call is refused at once and no card is shown. */
export type Verdict = { action: 'allow'; reason: string } | { action: 'ask'; reason: string } | { action: 'deny'; reason: string };

/** `readonly` is the policy of a side chat: reads inside the folder are answered, everything else is denied. */
export type PolicyMode = 'normal' | 'readonly' | 'verify';

const READ_ONLY = new Set(['read', 'search', 'think']);

/**
 * Paths named in a tool call: ACP `locations` plus the usual raw-input keys. Arrays and nested `paths` are read too.
 * A path ACC cannot find out stays unknown, and the policy treats an unknown path of a file read as outside.
 */
export function pathsOf(locations: { path: string }[] | null | undefined, rawInput: unknown): string[] {
  const found = new Set<string>();
  for (const location of locations ?? []) if (typeof location.path === 'string' && location.path) found.add(location.path);
  const visit = (value: unknown, depth: number): void => {
    if (depth > 2 || typeof value !== 'object' || value === null) return;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (/^(path|file|file_path|filepath|filename|target_file|targetfile|source|destination|uri)$/i.test(key) && typeof item === 'string' && item) {
        found.add(item.replace(/^file:\/\//, ''));
      } else if (/^(paths|files)$/i.test(key) && Array.isArray(item)) {
        for (const entry of item) if (typeof entry === 'string' && entry) found.add(entry);
      } else if (typeof item === 'object') {
        visit(item, depth + 1);
      }
    }
  };
  visit(rawInput, 0);
  return [...found];
}

export function commandOf(rawInput: unknown): string | null {
  if (typeof rawInput !== 'object' || rawInput === null) return null;
  const record = rawInput as Record<string, unknown>;
  for (const key of ['command', 'cmd', 'script']) if (typeof record[key] === 'string' && record[key]) return record[key] as string;
  return null;
}

/** First word of a command line, the part a user would recognise (`git`, `pnpm`, `echo`). */
export function programOf(command: string | null | undefined): string {
  const first = (command ?? '').trim().split(/\s+/)[0] ?? '';
  return path.basename(first) || 'command';
}

/**
 * Permission policy of one session. Reading inside the session folder is answered at once; writing, running a command,
 * network and anything outside the folder are asked. "Always" is remembered for this policy object only, which lives as
 * long as the session: it is never written to disk and never reaches the agent as an agent-side "always".
 */
export class SessionPolicy {
  private readonly remembered = new Set<string>();

  constructor(
    readonly cwd: string,
    readonly mode: PolicyMode = 'normal',
    private readonly commands: readonly string[] = []
  ) {}

  get readonly(): boolean {
    return this.mode !== 'normal';
  }

  /** Key an "always" answer is remembered under: the kind, and for a command also its program, so `git` does not unlock `rm`. */
  keyOf(info: ToolInfo): string {
    const kind = info.kind ?? 'other';
    if (kind === 'execute') return `execute:${programOf(info.command ?? info.title)}`;
    if (kind === 'other') return `other:${info.title ?? ''}`;
    return kind;
  }

  allInside(info: ToolInfo): boolean {
    return info.paths.every((p) => isInside(this.cwd, p));
  }

  evaluate(info: ToolInfo): Verdict {
    const kind = info.kind ?? 'other';
    if (this.readonly) return this.evaluateReadonly(info, kind);
    if (!this.allInside(info)) return { action: 'ask', reason: 'outside the session folder' };
    if (this.remembered.has(this.keyOf(info))) return { action: 'allow', reason: 'always allowed in this session' };
    if (READ_ONLY.has(kind)) {
      // A file read whose path ACC cannot see could be anywhere.
      if (kind === 'read' && info.paths.length === 0) return { action: 'ask', reason: 'read of an unknown path' };
      return { action: 'allow', reason: `${kind} inside the session folder` };
    }
    if (kind === 'fetch') return { action: 'ask', reason: 'network access' };
    if (kind === 'execute') return { action: 'ask', reason: 'runs a command' };
    if (kind === 'edit' || kind === 'delete' || kind === 'move') return { action: 'ask', reason: 'changes files' };
    return { action: 'ask', reason: 'unknown kind of action' };
  }

  /**
   * A read-only session never asks. A read, search or think step inside the folder is allowed; a file read whose path is
   * unknown is denied, like everything else. A shell command is denied whatever it says, because a command line cannot be
   * proven free of writes.
   */
  private evaluateReadonly(info: ToolInfo, kind: string): Verdict {
    if (!this.allInside(info)) return { action: 'deny', reason: 'read-only: outside the session folder' };
    if (kind === 'execute' && this.mode === 'verify' && info.command) {
      const command = info.command.trim();
      // Require a bare program. Operators and interpolation can change what the shell runs.
      const direct = /^[a-z0-9_-]+(?:(?:[^'"&|;<>()^\\\x60$%!\r\n])|"[^"\\\x60$%!\r\n]*"|'[^'&|;<>()^\\\x60$%!\r\n]*')*$/i;
      if (/^[a-z0-9_-]+(?:\s|$)/i.test(command) && direct.test(command) && this.commands.includes(programOf(command))) {
        return { action: 'allow', reason: 'verify: program is allowed' };
      }
    }
    if (!READ_ONLY.has(kind)) return { action: 'deny', reason: `read-only: ${kind} is not allowed` };
    if (kind === 'read' && info.paths.length === 0) return { action: 'deny', reason: 'read-only: read of an unknown path' };
    return { action: 'allow', reason: `${kind} inside the session folder` };
  }

  /** Remember an "Always allow in this session" answer. Refused for a call outside the folder, which is always asked, and in a read-only session. */
  remember(info: ToolInfo): boolean {
    if (this.readonly || !this.allInside(info)) return false;
    this.remembered.add(this.keyOf(info));
    return true;
  }

  get rememberedKeys(): string[] {
    return [...this.remembered];
  }
}

const KIND_FOR: Record<Decision, string[]> = {
  allow_once: ['allow_once', 'allow_always'],
  allow_session: ['allow_once', 'allow_always'],
  reject: ['reject_once', 'reject_always'],
};

/**
 * The option id to send back for a decision. "Always allow in this session" answers with the agent's "allow once", so the
 * agent does not keep its own permanent trust: ACC remembers it, for this session only.
 */
export function pickOption(options: PermissionOption[], decision: Decision): PermissionOption | undefined {
  for (const kind of KIND_FOR[decision]) {
    const hit = options.find((option) => option.kind === kind);
    if (hit) return hit;
  }
  return undefined;
}
