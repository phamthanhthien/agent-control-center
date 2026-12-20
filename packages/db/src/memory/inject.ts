import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  HANDOFF_MAX_BYTES,
  INJECT_MAX_AGE_MS,
  INJECT_MAX_BYTES,
  MEMORY_HEADER,
  MEMORY_MAX_BYTES,
  MEMORY_MAX_ITEMS,
  PROFILE_HEADER,
  PROFILE_INJECT_MAX_BYTES,
  branchSlug,
  cutBytes,
  memoryInjectFile,
  redactText,
  splitMemoryFile,
} from '@acc/hooks-runtime';
import type { AccDatabase } from '../client.js';
import { handoffSettings, listHandoffs, onHandoffFilesWritten, renderInject, type HandoffRow } from '../sessions/handoff.js';
import { getProjectProfile, profileText } from './graph.js';
import { rankMemories } from './rank.js';
import { agentStatuses, listMemorySettings, memorySettings } from './settings.js';
import type { MemoryRow } from './types.js';
import type { ProjectOnlySetting } from '@acc/core';

/*
 * The memory block printed at session start. It is computed here, in the background, and written to
 * `~/.acc/memory-inject/<repo>/<branch>.txt`; the hook only reads that file (never SQLite, never a search, never an embedding),
 * so the hook stays near 50 ms. Triggers: every handoff file write (ingest, tick, handoff edits), and the callers that change a
 * memory (CLI, dashboard, MCP, extraction) through `refreshMemoryInject`.
 *
 * File layout: `# acc-memory updated=<ISO>`, then `[ACC profile · repo]` + lines (at most 0.5 KB), a blank line, then
 * `[ACC memory · repo · N mục]` + one line per memory (at most 1.5 KB, 8 items).
 */

/** Most memories in the session-start block. */
export const MEMORY_BLOCK_ITEMS = MEMORY_MAX_ITEMS;
export const MEMORY_INJECT_DIR = 'memory-inject';
export const MEMORY_ROOTS_FILE = 'memory.json';
/** Characters of a memory id printed in the block. Enough for `memory_forget` and the recall log to resolve it. */
export const MEMORY_ID_PREFIX = 12;
/** Longest text of one printed memory, in bytes. A memory is at most 300 characters, but several short ones beat one long one. */
const LINE_TEXT_MAX_BYTES = 280;

export interface MemoryBlock {
  /** `[ACC profile · repo]` and its lines, or ''. */
  profile: string;
  /** `[ACC memory · repo · N mục]` and its lines, or ''. */
  memory: string;
  /** Full ids of the memories printed, in order. */
  ids: string[];
}

/** One printed line: `- (fix) text [mem:01KB...]`, with `chưa xác nhận` for a memory nobody confirmed (spec §5.1). */
export function memoryLine(memory: MemoryRow, maxTextBytes = LINE_TEXT_MAX_BYTES): string {
  const label = memory.status === 'pending' ? `${memory.type}, chưa xác nhận` : memory.type;
  return `- (${label}) ${cutBytes(memory.text.replace(/\s+/g, ' ').trim(), maxTextBytes)} [mem:${memory.id.slice(0, MEMORY_ID_PREFIX)}]`;
}

function fit(header: string, lines: string[], max: number): string[] {
  const kept: string[] = [];
  for (const line of lines) {
    if (Buffer.byteLength([header, ...kept, line].join('\n')) > max) continue;
    kept.push(line);
  }
  return kept;
}

/** Profile part: the hand-written summary when there is one, else the generated one, cut to 0.5 KB at a line end. */
export function renderProfileBlock(db: AccDatabase, workspace: string, max = PROFILE_INJECT_MAX_BYTES): string {
  const text = profileText(getProjectProfile(db, workspace)).trim();
  if (!text) return '';
  const header = `${PROFILE_HEADER} · ${workspace}]`;
  const lines = fit(
    header,
    text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    max
  );
  return lines.length ? redactText([header, ...lines].join('\n')) : '';
}

export interface MemoryBlockOptions {
  /** Project-only mode to rank with instead of the stored one (a preview). */
  projectOnly?: ProjectOnlySetting;
  /** What the session is about: branch, goal, next step, files. Empty ranks by priors alone. */
  query?: string;
  maxItems?: number;
  maxBytes?: number;
  now?: number;
}

/** Memory part: the best `maxItems` memories for the repo that fit in `maxBytes`, with their full ids. */
export function renderMemoryBlock(db: AccDatabase, workspace: string, options: MemoryBlockOptions = {}): { text: string; ids: string[] } {
  const maxItems = options.maxItems ?? MEMORY_MAX_ITEMS;
  const maxBytes = options.maxBytes ?? MEMORY_MAX_BYTES;
  const hits = rankMemories(db, {
    query: options.query,
    workspace,
    status: agentStatuses(db, workspace),
    fill: true,
    skipProfileFacts: true,
    limit: maxItems,
    now: options.now,
    ...(options.projectOnly ? { projectOnly: options.projectOnly } : {}),
  });
  if (hits.length === 0) return { text: '', ids: [] };
  // The header names the count, so size it for two digits and fill the lines first.
  const placeholder = `${MEMORY_HEADER} · ${workspace} · 99 mục]`;
  const lines: string[] = [];
  const ids: string[] = [];
  for (const hit of hits) {
    const line = memoryLine(hit.memory);
    if (Buffer.byteLength([placeholder, ...lines, line].join('\n')) > maxBytes) {
      // The first item may be long; never print an empty block because of it.
      if (lines.length > 0) continue;
      const room = maxBytes - Buffer.byteLength(placeholder) - 40;
      if (room < 40) continue;
      lines.push(memoryLine(hit.memory, room));
      ids.push(hit.memory.id);
      continue;
    }
    lines.push(line);
    ids.push(hit.memory.id);
  }
  if (lines.length === 0) return { text: '', ids: [] };
  return { text: redactText([`${MEMORY_HEADER} · ${workspace} · ${lines.length} mục]`, ...lines].join('\n')), ids };
}

/** Search text for a thread: branch, goal, next step, last prompt and the files it touched. */
export function threadQuery(row: HandoffRow | null, branch: string | null): string {
  const parts: string[] = [];
  if (branch) parts.push(branch);
  if (row) {
    const { auto, narrative } = row;
    parts.push(narrative?.goal ?? auto.firstPrompt ?? '', narrative?.next ?? '', narrative?.decisions ?? '', auto.lastPrompt ?? '');
    parts.push(...auto.files.slice(0, 10).map((file) => file.path));
  }
  return parts.filter(Boolean).join(' ').slice(0, 1500);
}

export function renderMemoryInject(
  db: AccDatabase,
  workspace: string,
  row: HandoffRow | null,
  branch: string | null,
  now: number = Date.now(),
  projectOnly?: ProjectOnlySetting
): MemoryBlock {
  const memory = renderMemoryBlock(db, workspace, { query: threadQuery(row, branch), now, ...(projectOnly ? { projectOnly } : {}) });
  return { profile: renderProfileBlock(db, workspace), memory: memory.text, ids: memory.ids };
}

function writePrivate(file: string, text: string): void {
  try {
    if (readFileSync(file, 'utf8') === text) return;
  } catch {
    // Not written yet.
  }
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text, { mode: 0o600 });
  renameSync(temporary, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Not every file system supports modes.
  }
}

function fileBody(block: MemoryBlock, now: number): string {
  const body = [block.profile, block.memory].filter(Boolean).join('\n\n');
  return body ? `# acc-memory updated=${new Date(now).toISOString()}\n${body}\n` : '';
}

/**
 * Bring `~/.acc/memory-inject/` and `~/.acc/memory.json` in line with the database: one file per branch that has a recent
 * handoff, plus `_.txt` for a branch with none; only for repos with memory and memory inject on. Never throws.
 */
export function writeMemoryInjectFiles(db: AccDatabase, accHome: string, now: number = Date.now()): void {
  try {
    const workspaces = db.$sqlite.prepare('SELECT id, path,gateway_line FROM workspaces ORDER BY id').all() as {
      id: string;
      path: string;
      gateway_line: string | null;
    }[];
    const roots: { root: string; id: string }[] = [];
    const wanted = new Set<string>();
    for (const workspace of workspaces) {
      const inject = memorySettings(db, workspace.id).inject;
      if (!workspace.path || (!inject && !workspace.gateway_line)) continue;
      const files: [string | null, HandoffRow | null][] = [[null, null]];
      const seen = new Set<string>();
      for (const row of listHandoffs(db, { workspaceId: workspace.id })) {
        if (seen.has(row.branch) || now - Date.parse(row.updatedAt) > INJECT_MAX_AGE_MS) continue;
        seen.add(row.branch);
        files.push([row.branch, row]);
      }
      let wrote = false;
      for (const [branch, row] of files) {
        const file = memoryInjectFile(accHome, workspace.id, branch);
        const block = renderMemoryInject(db, workspace.id, row, branch, now);
        const body = fileBody(
          { ...block, profile: inject ? block.profile : '', memory: [workspace.gateway_line, inject ? block.memory : ''].filter(Boolean).join('\n') },
          now
        );
        if (!body) continue;
        wanted.add(file);
        wrote = true;
        // The header carries the time; keep the file as it was when nothing else changed, so mtime and content are stable.
        writePrivate(file, keepStamp(file, body));
      }
      if (wrote) roots.push({ root: workspace.path, id: workspace.id });
    }
    const top = path.join(accHome, MEMORY_INJECT_DIR);
    if (existsSync(top)) {
      for (const entry of readdirSync(top, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        for (const name of readdirSync(path.join(top, entry.name))) {
          const file = path.join(top, entry.name, name);
          if (!wanted.has(file)) rmSync(file, { force: true });
        }
      }
    }
    writePrivate(path.join(accHome, MEMORY_ROOTS_FILE), `${JSON.stringify({ roots }, null, 1)}\n`);
  } catch {
    // A read-only ACC_HOME only means the files stay as they were.
  }
}

/** Reuse the old timestamp when only the timestamp would change. */
function keepStamp(file: string, body: string): string {
  try {
    const old = readFileSync(file, 'utf8');
    const strip = (text: string): string => text.replace(/^# acc-memory updated=\S+\n/, '');
    return strip(old) === strip(body) ? old : body;
  } catch {
    return body;
  }
}

/** Rewrite the memory blocks now. Call after a memory changed (CLI, dashboard, MCP save, extraction). Never throws. */
export function refreshMemoryInject(db: AccDatabase, accHome: string, now: number = Date.now()): void {
  writeMemoryInjectFiles(db, accHome, now);
}

onHandoffFilesWritten((db, accHome, now) => writeMemoryInjectFiles(db, accHome, now));

/* ------------------------------------------------------------------ budget usage (Settings) */

export interface InjectUsageRow {
  workspaceId: string;
  branch: string | null;
  handoffInject: boolean;
  memoryInject: boolean;
  handoffBytes: number;
  profileBytes: number;
  memoryBytes: number;
  items: number;
  /** What a session start prints for this repo's newest thread, separators included. */
  totalBytes: number;
  maxBytes: number;
  handoffMax: number;
  profileMax: number;
  memoryMax: number;
}

const bytes = (text: string): number => Buffer.byteLength(text);

/** How much of the 4 KB block each repo uses now: handoff, profile, memory, and how many memories were printed. */
export function injectUsage(db: AccDatabase, accHome: string): InjectUsageRow[] {
  const rows: InjectUsageRow[] = [];
  for (const setting of listMemorySettings(db)) {
    const handoff = listHandoffs(db, { workspaceId: setting.workspaceId })[0] ?? null;
    const handoffOn = handoffSettings(db, setting.workspaceId).inject;
    const handoffBody =
      handoff && handoffOn
        ? renderInject(handoff)
            .replace(/^# acc-handoff[^\n]*\n/, '')
            .trim()
        : '';
    let parts = { profile: '', memory: '' };
    for (const branch of handoff ? [handoff.branch, null] : [null]) {
      try {
        parts = splitMemoryFile(readFileSync(memoryInjectFile(accHome, setting.workspaceId, branch), 'utf8'));
        break;
      } catch {
        // No file for this branch.
      }
    }
    const items = parts.memory ? parts.memory.split('\n').filter((line) => line.startsWith('- (')).length : 0;
    if (!setting.inject && !handoffOn) continue;
    const sections = [handoffBody, parts.profile, parts.memory].filter(Boolean);
    rows.push({
      workspaceId: setting.workspaceId,
      branch: handoff?.branch ?? null,
      handoffInject: handoffOn,
      memoryInject: setting.inject,
      handoffBytes: bytes(handoffBody),
      profileBytes: bytes(parts.profile),
      memoryBytes: bytes(parts.memory),
      items,
      totalBytes: bytes(sections.join('\n\n')),
      maxBytes: INJECT_MAX_BYTES,
      handoffMax: HANDOFF_MAX_BYTES,
      profileMax: PROFILE_INJECT_MAX_BYTES,
      memoryMax: MEMORY_MAX_BYTES,
    });
  }
  return rows;
}

export interface InjectPreview {
  workspaceId: string;
  branch: string | null;
  handoff: string;
  profile: string;
  memory: string;
  ids: string[];
  handoffBytes: number;
  profileBytes: number;
  memoryBytes: number;
  totalBytes: number;
  /** The text a session start prints, parts joined by a blank line. */
  text: string;
}

/** What a session start would print for a repo right now, computed from the database (not from the files). Used by `acc memory inject show`. */
export function previewInject(
  db: AccDatabase,
  workspaceId: string,
  options: { branch?: string; now?: number; projectOnly?: ProjectOnlySetting } = {}
): InjectPreview {
  const now = options.now ?? Date.now();
  const rows = listHandoffs(db, { workspaceId });
  const row = (options.branch ? rows.find((item) => item.branch === options.branch) : rows[0]) ?? null;
  const branch = row?.branch ?? options.branch ?? null;
  const handoff = row
    ? renderInject(row)
        .replace(/^# acc-handoff[^\n]*\n/, '')
        .trim()
    : '';
  const block = renderMemoryInject(db, workspaceId, row, branch, now, options.projectOnly);
  const text = [handoff, block.profile, block.memory].filter(Boolean).join('\n\n');
  return {
    workspaceId,
    branch,
    handoff,
    profile: block.profile,
    memory: block.memory,
    ids: block.ids,
    handoffBytes: bytes(handoff),
    profileBytes: bytes(block.profile),
    memoryBytes: bytes(block.memory),
    totalBytes: bytes(text),
    text,
  };
}

/** Branch file name for tests and tools. */
export function memoryInjectName(branch: string | null): string {
  return `${branch ? branchSlug(branch) : '_'}.txt`;
}
