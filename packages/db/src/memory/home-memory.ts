import type { AccDatabase } from '../client.js';
import { addMemory, findDuplicate, forgetMemory, getMemory, inTransaction } from './store.js';
import { cleanMemoryText, normalizeForMatch } from './text.js';
import { isMemoryType, MEMORY_TEXT_MAX, type MemoryScope, type MemoryType } from './types.js';

/*
 * Memories shared through a home repo (docs/design/home-repo.md 6). A home holds `memory/global.jsonl` and
 * `memory/<manifest id>.jsonl`, one memory per line in the record shape of `acc memory export --format json`. Reading
 * trusts almost nothing in a line: only `id`, `text` and `type` are used. Where a memory lands (global or one repo), its
 * status and its confidence are decided here, so a shared file cannot pin, approve or rank its own memories.
 * This module does no file work; the CLI reads and writes the files.
 */

/** Key of the file for memories that belong to no repo. */
export const HOME_GLOBAL_KEY = 'global';
/** More lines than this in one file are ignored, with a warning. */
export const HOME_MEMORY_MAX_LINES = 2000;

export interface HomeMemoryLine {
  /** Id of the memory on the machine that published it. The identity of the line. */
  id: string;
  text: string;
  type: MemoryType;
}

export interface ParsedHomeMemories {
  lines: HomeMemoryLine[];
  /** Lines that were left out, each with the reason. */
  problems: string[];
}

const LINE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Reads the lines of one `memory/*.jsonl` file. A bad line is reported and skipped; it never stops the rest. */
export function parseHomeMemoryLines(content: string, file: string): ParsedHomeMemories {
  const result: ParsedHomeMemories = { lines: [], problems: [] };
  const seen = new Set<string>();
  const rows = content.split(/\r?\n/);
  for (let index = 0; index < rows.length; index += 1) {
    const raw = (rows[index] ?? '').trim();
    if (!raw) continue;
    const where = `${file}:${index + 1}`;
    if (result.lines.length + result.problems.length >= HOME_MEMORY_MAX_LINES) {
      result.problems.push(`${file}: more than ${HOME_MEMORY_MAX_LINES} lines, the rest is ignored`);
      break;
    }
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      result.problems.push(`${where}: not JSON`);
      continue;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      result.problems.push(`${where}: not a memory record`);
      continue;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.id !== 'string' || !LINE_ID.test(record.id)) {
      result.problems.push(`${where}: missing or unusable id`);
      continue;
    }
    if (typeof record.text !== 'string' || !isMemoryType(record.type)) {
      result.problems.push(`${where}: needs a text and a type (decision, fix, convention, lesson or fact)`);
      continue;
    }
    if (seen.has(record.id)) {
      result.problems.push(`${where}: id ${record.id} is already used above`);
      continue;
    }
    let text: string;
    try {
      text = cleanMemoryText(record.text).text;
    } catch {
      result.problems.push(`${where}: the text is empty or longer than ${MEMORY_TEXT_MAX} characters`);
      continue;
    }
    seen.add(record.id);
    result.lines.push({ id: record.id, text, type: record.type });
  }
  return result;
}

/* ------------------------------------------------------------------ reading a home into acc.db */

export interface HomeMemoryFileInput {
  /** `global`, or the id of the workspace manifest the file belongs to. */
  key: string;
  /** Path inside the home, for messages. */
  file: string;
  content: string;
  /** Local workspaces that match the manifest. Empty for `global`, and for a repo this machine does not have. */
  workspaces: string[];
}

export interface HomeMemorySyncInput {
  homeId: string;
  /** Every memory file of the home that could be read. */
  files: HomeMemoryFileInput[];
  /** Keys whose file exists but was not read (too large, no such manifest). Memories already imported from them stay. */
  untouched?: string[];
  now?: number;
}

export interface HomeMemorySyncResult {
  /** Memories added. */
  created: number;
  /** Lines already imported earlier, or already known as a memory of this machine. */
  known: number;
  /** Memories forgotten because their line left the file. */
  removed: number;
  /** Lines of a repo this machine has no workspace for. They are read again once a workspace matches. */
  waiting: number;
  warnings: string[];
  ids: string[];
}

const lineKey = (fileKey: string, id: string): string => `${fileKey}/${id}`;

/**
 * Brings the memories of a home into `acc.db`: a line becomes an active memory (`origin_method` `home`) in the workspace
 * that matched its manifest, or a global one. A line is imported once: a text this machine already has (the person's own
 * memory, or one imported before) is left as it is, and a memory the person forgot is not brought back. A memory whose
 * line left the file is forgotten (restorable for 30 days like any forgotten memory). One transaction.
 */
export function syncHomeMemories(db: AccDatabase, input: HomeMemorySyncInput): HomeMemorySyncResult {
  const result: HomeMemorySyncResult = { created: 0, known: 0, removed: 0, waiting: 0, warnings: [], ids: [] };
  const sqlite = db.$sqlite;
  const now = input.now ?? Date.now();
  const stamp = new Date(now).toISOString();
  const untouched = new Set(input.untouched ?? []);
  return inTransaction(db, () => {
    const present = new Map<string, Set<string>>();
    const hasLink = sqlite.prepare('SELECT 1 AS hit FROM home_memories WHERE home_id = ? AND line_key = ? AND target_workspace = ?');
    const addLink = sqlite.prepare('INSERT OR IGNORE INTO home_memories (home_id, line_key, target_workspace, memory_id, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const file of input.files) {
      const parsed = parseHomeMemoryLines(file.content, file.file);
      result.warnings.push(...parsed.problems);
      present.set(file.key, new Set(parsed.lines.map((line) => line.id)));
      const global = file.key === HOME_GLOBAL_KEY;
      const scope: MemoryScope = global ? 'global' : 'repo';
      const targets = global ? [''] : file.workspaces;
      if (!global && targets.length === 0 && parsed.lines.length > 0) {
        result.waiting += parsed.lines.length;
        continue;
      }
      for (const line of parsed.lines) {
        for (const target of targets) {
          const key = lineKey(file.key, line.id);
          if (hasLink.get(input.homeId, key, target)) {
            result.known += 1;
            continue;
          }
          if (findDuplicate(db, line.text, line.type, scope, global ? null : target)) {
            result.known += 1;
            continue;
          }
          const added = addMemory(db, {
            text: line.text,
            type: line.type,
            scope,
            workspace: global ? null : target,
            method: 'home',
            status: 'active',
            reason: `shared by home ${input.homeId} (${file.file})`,
            dedup: false,
            now,
          });
          addLink.run(input.homeId, key, target, added.memory.id, stamp);
          result.created += 1;
          result.ids.push(added.memory.id);
        }
      }
    }
    const links = sqlite.prepare('SELECT line_key, target_workspace, memory_id FROM home_memories WHERE home_id = ?').all(input.homeId) as {
      line_key: string;
      target_workspace: string;
      memory_id: string;
    }[];
    const drop = sqlite.prepare('DELETE FROM home_memories WHERE home_id = ? AND line_key = ? AND target_workspace = ?');
    for (const link of links) {
      const slash = link.line_key.indexOf('/');
      const fileKey = link.line_key.slice(0, slash);
      const id = link.line_key.slice(slash + 1);
      if (untouched.has(fileKey) || present.get(fileKey)?.has(id)) continue;
      const memory = getMemory(db, link.memory_id);
      if (memory && memory.status !== 'forgotten') {
        forgetMemory(db, memory.id, { by: 'import', reason: `no longer in home ${input.homeId}`, now });
        result.removed += 1;
      }
      drop.run(input.homeId, link.line_key, link.target_workspace);
    }
    return result;
  });
}

/* ------------------------------------------------------------------ writing memories to publish */

export interface HomeProposeTarget {
  /** `global`, or the id of the workspace manifest. */
  key: string;
  /** Local workspaces that match the manifest (ignored for `global`). */
  workspaces: string[];
  /** Text of the file as it is now; empty when the file does not exist yet. */
  existing: string;
}

export interface HomeProposeInput {
  homeId: string;
  targets: HomeProposeTarget[];
}

export interface HomeProposal {
  key: string;
  /** JSON lines to append, oldest memory first. */
  lines: string[];
  /** The memories behind `lines`, in the same order. */
  memories: { id: string; text: string; type: MemoryType }[];
}

interface PublishRow {
  id: string;
  text: string;
  type: string;
  scope: string;
  confidence: number;
  created_at: string;
  updated_at: string;
  origin_method: string;
}

/**
 * Active memories that are not yet in the home's files, as lines to append. Only `active` memories are offered (a
 * `pending` one was never confirmed), never one that came from a home, and for a repo only workspaces that matched a
 * manifest. The text is cleaned again (secrets redacted). The line keeps the record shape of `acc memory export`, with
 * what belongs to this machine left out: versions, sources and entities are empty and the flags are cleared.
 */
export function proposeHomeMemories(db: AccDatabase, input: HomeProposeInput): HomeProposal[] {
  const sqlite = db.$sqlite;
  const linked = new Set((sqlite.prepare('SELECT memory_id FROM home_memories').all() as { memory_id: string }[]).map((row) => row.memory_id));
  const proposals: HomeProposal[] = [];
  for (const target of input.targets) {
    const global = target.key === HOME_GLOBAL_KEY;
    if (!global && target.workspaces.length === 0) continue;
    const parsed = parseHomeMemoryLines(target.existing, `memory/${target.key}.jsonl`);
    const ids = new Set(parsed.lines.map((line) => line.id));
    const known = new Set(parsed.lines.map((line) => `${line.type}|${normalizeForMatch(line.text)}`));
    const rows = global
      ? (sqlite
          .prepare("SELECT * FROM memories WHERE status = 'active' AND scope = 'global' AND origin_method != 'home' ORDER BY created_at, id")
          .all() as unknown as PublishRow[])
      : (sqlite
          .prepare(
            `SELECT * FROM memories WHERE status = 'active' AND scope = 'repo' AND origin_method != 'home'
               AND origin_workspace IN (${target.workspaces.map(() => '?').join(', ')}) ORDER BY created_at, id`
          )
          .all(...target.workspaces) as unknown as PublishRow[]);
    const proposal: HomeProposal = { key: target.key, lines: [], memories: [] };
    for (const row of rows) {
      if (linked.has(row.id) || ids.has(row.id) || !isMemoryType(row.type)) continue;
      let text: string;
      try {
        text = cleanMemoryText(row.text).text;
      } catch {
        continue;
      }
      const signature = `${row.type}|${normalizeForMatch(text)}`;
      if (known.has(signature)) continue;
      known.add(signature);
      proposal.lines.push(JSON.stringify(publishedRecord(row, text, global ? null : target.key)));
      proposal.memories.push({ id: row.id, text, type: row.type });
    }
    if (proposal.lines.length > 0) proposals.push(proposal);
  }
  return proposals;
}

function publishedRecord(row: PublishRow, text: string, manifestId: string | null): Record<string, unknown> {
  return {
    id: row.id,
    text,
    type: row.type,
    scope: row.scope,
    // The manifest id is the shared name of the repo; the local folder name stays on this machine.
    originWorkspace: manifestId,
    status: 'active',
    confidence: row.confidence,
    strength: 1,
    count: 1,
    pinned: false,
    stale: false,
    conflict: false,
    version: 1,
    originMethod: row.origin_method,
    lastUsedAt: null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    supersededBy: null,
    forgottenAt: null,
    deleteProposedAt: null,
    versions: [],
    sources: [],
    entities: [],
  };
}
