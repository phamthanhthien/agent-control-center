/**
 * Session content: what an agent was asked, what it answered, which tools it ran and what it changed
 * (spec-phase1 §8.5, owner decisions of 26/11/2026). Types only.
 *
 * PRIVACY: this data stays on the machine. Nothing in ACC may send it anywhere, and Team Center sync (Phase 2) must
 * exclude it. Secrets are redacted before anything is written, including to the spool.
 */

export type ContentKind = 'prompt' | 'reply' | 'thought' | 'tool' | 'edit' | 'shell';

export interface ContentEdit {
  path: string;
  op: 'create' | 'edit' | 'delete';
  /** Text that was replaced (Cursor `old_string`, Claude `old_string`, Kiro `oldStr`). */
  old?: string;
  /** Replacement text, or the whole new file for a create. */
  new?: string;
  /** Raw patch text (Codex `apply_patch`). */
  patch?: string;
  /** The file is `.env*`, under `~/.ssh` or `~/.aws`: only the path is kept. */
  redacted?: boolean;
}

/** One line of the content spool. Written by the hot path, already redacted. */
export interface ContentRecord {
  v: 1;
  /** Links the record to the metadata event with the same `cid`. */
  cid: string;
  ts: number;
  target: string;
  surface: 'ide' | 'cli' | 'unknown';
  native: string;
  sessionKey: string | null;
  turnKey?: string;
  root?: string;
  kind: ContentKind;
  /** prompt, reply, thought */
  text?: string;
  tool?: string;
  useId?: string;
  /** Redacted tool input as text. */
  input?: string;
  /** Redacted tool output as text. */
  output?: string;
  ok?: boolean;
  durationMs?: number;
  /** Full redacted command line for shell tools. */
  command?: string;
  edits?: ContentEdit[];
  /** Claude Code and Codex: transcript file to read for the reply at ingest. Never stored. */
  transcript?: string;
  /** No metadata event carries this record (Cursor `afterShellExecution`). */
  standalone?: boolean;
}

/** A record as stored under `~/.acc/content/`: the spool fields plus the diff built at ingest. */
export interface StoredContent {
  eid: string | null;
  ts: number;
  kind: ContentKind;
  text?: string;
  tool?: string;
  useId?: string;
  input?: string;
  output?: string;
  ok?: boolean;
  durationMs?: number;
  command?: string;
  files?: { path: string; op: 'create' | 'edit' | 'delete'; added: number; removed: number; diff?: string; redacted?: boolean }[];
}

/** Content retention in days (owner decision 5). Metadata keeps its own 180 days. */
export const CONTENT_RETENTION_DAYS = 30;
