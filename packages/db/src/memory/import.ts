import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { AccDatabase } from '../client.js';
import { EXPORT_FORMAT, type ExportedMemory, type MemoryExport } from './export.js';
import { addMemory, findDuplicate, getMemory, inTransaction, reindexMemory } from './store.js';
import { cleanMemoryText, normalizeForMatch } from './text.js';
import { MemoryError, isMemoryScope, isMemoryType, type MemoryScope, type MemoryType } from './types.js';

export type ImportFormat = 'markdown' | 'acc-json' | 'agentmemory' | 'repo';

export interface ImportOptions {
  format?: ImportFormat;
  /** File name, used to tell formats apart and to label the source. */
  fileName?: string;
  /** Repo the imported memories belong to (needed for scope `repo`). */
  workspace?: string;
  /** Default scope. `repo` when a workspace is given, else `global`. */
  scope?: MemoryScope;
  /** Default type for items that do not say one. Rule files default to `convention`, everything else to `fact`. */
  type?: MemoryType;
}

export interface ImportCandidate {
  text: string;
  type: MemoryType;
  scope: MemoryScope;
  workspace: string | null;
  /** Where it was read from: a file, or the id in the exported database. */
  from: string;
  truncated: boolean;
  createdAt?: string;
  entities?: string[];
  /** A full exported record (acc-json): restored as it was, with versions and sources. */
  record?: ExportedMemory;
}

export type ImportAction = 'create' | 'merge' | 'skip';

export interface ImportPlanItem extends ImportCandidate {
  action: ImportAction;
  reason?: string;
  existingId?: string;
  existingText?: string;
}

export interface ImportPlan {
  format: ImportFormat;
  items: ImportPlanItem[];
  warnings: string[];
  counts: { create: number; merge: number; skip: number };
}

export interface ImportResult {
  created: number;
  merged: number;
  skipped: number;
  ids: string[];
}

/* ------------------------------------------------------------------ markdown */

const TYPE_HEADINGS: [RegExp, MemoryType][] = [
  [/^(decisions?|quyết định|quyet dinh)$/i, 'decision'],
  [/^(fix(es)?|bug ?fix(es)?|sửa lỗi|sua loi)$/i, 'fix'],
  [/^(conventions?|rules?|quy ước|quy uoc)$/i, 'convention'],
  [/^(lessons?( learned)?|bài học|bai hoc)$/i, 'lesson'],
  [/^(facts?|notes?|hiểu biết|hieu biet)$/i, 'fact'],
];

const TYPE_PREFIX = /^\s*(?:[[(]\s*(decision|fix|convention|lesson|fact)\s*[\])]\s*[:\-–]?|(decision|fix|convention|lesson|fact)\s*[:\-–])\s*/i;
const BULLET = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const MIN_ITEM = 8;
const MAX_FILE_BYTES = 200 * 1024;

function stripFrontmatter(source: string): string {
  return source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

/** One pass: drop `<!-- acc:begin -->` ... `<!-- acc:end -->` regions and every other HTML comment. Linear. */
function stripCommentsOnce(source: string): string {
  let out = '';
  let at = 0;
  // Once a search for an end marker fails, no later begin marker can have one either.
  let endMissing = false;
  for (;;) {
    const open = source.indexOf('<!--', at);
    if (open < 0) break;
    const close = source.indexOf('-->', open + 4);
    if (close < 0) break;
    out += source.slice(at, open);
    at = close + 3;
    if (endMissing || source.slice(open + 4, close).trim() !== 'acc:begin') continue;
    // Skip to the end marker when there is one; otherwise only the begin marker is dropped.
    let scan = at;
    for (;;) {
      const next = source.indexOf('<!--', scan);
      const nextClose = next < 0 ? -1 : source.indexOf('-->', next + 4);
      if (nextClose < 0) {
        endMissing = true;
        break;
      }
      if (source.slice(next + 4, nextClose).trim() === 'acc:end') {
        at = nextClose + 3;
        break;
      }
      scan = nextClose + 3;
    }
  }
  return out + source.slice(at);
}

/** Repeats until nothing changes, so `<!<!-- x -->-- y -->` cannot rebuild a comment from the leftovers. */
export function stripManagedBlocks(source: string): string {
  let current = source;
  for (;;) {
    const next = stripCommentsOnce(current);
    if (next === current) return current;
    current = next;
  }
}

function tidyItem(raw: string): string {
  return raw
    .replace(/\*\*|__/g, '')
    .replace(/^\[[ xX]\]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ParsedItem {
  text: string;
  type?: MemoryType;
}

/** Bullets of a markdown document. A heading such as `## Fixes` sets the type of the bullets under it. */
export function parseMarkdownItems(source: string, options: { paragraphsIfNoBullets?: boolean } = {}): ParsedItem[] {
  const text = stripManagedBlocks(stripFrontmatter(source.replace(/\r\n/g, '\n')));
  const lines = text.split('\n');
  const items: ParsedItem[] = [];
  let headingType: MemoryType | undefined;
  let fenced = false;
  let current: { indent: number; parts: string[]; type?: MemoryType } | null = null;
  const paragraphs: ParsedItem[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (!current) return;
    const joined = tidyItem(current.parts.join(' '));
    const prefix = TYPE_PREFIX.exec(joined);
    const type = prefix ? ((prefix[1] ?? prefix[2])!.toLowerCase() as MemoryType) : current.type;
    const body = prefix ? joined.slice(prefix[0].length).trim() : joined;
    if (body.length >= MIN_ITEM) items.push({ text: body, ...(type ? { type } : {}) });
    current = null;
  };
  const flushParagraph = () => {
    const joined = tidyItem(paragraph.join(' '));
    paragraph = [];
    if (joined.length >= 20 && !joined.startsWith('|') && !joined.startsWith('>'))
      paragraphs.push({ text: joined, ...(headingType ? { type: headingType } : {}) });
  };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      flush();
      flushParagraph();
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      flushParagraph();
      const title = heading[1]!.replace(/[*_`]/g, '').trim();
      headingType = TYPE_HEADINGS.find(([pattern]) => pattern.test(title))?.[1];
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      flush();
      flushParagraph();
      current = { indent: bullet[1]!.length, parts: [bullet[3]!], ...(headingType ? { type: headingType } : {}) };
      continue;
    }
    if (line.trim() === '') {
      flush();
      flushParagraph();
      continue;
    }
    if (current && (/^\s*/.exec(line)?.[0].length ?? 0) > current.indent) {
      current.parts.push(line.trim());
      continue;
    }
    flush();
    paragraph.push(line.trim());
  }
  flush();
  flushParagraph();
  return items.length === 0 && options.paragraphsIfNoBullets ? paragraphs : items;
}

/* ------------------------------------------------------------------ repo files */

const REPO_FILES = ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md', '.github/copilot-instructions.md'];
const REPO_DIRS: [string, RegExp][] = [
  ['.cursor/rules', /\.(md|mdc)$/i],
  ['.kiro/steering', /\.md$/i],
  ['.claude/rules', /\.md$/i],
];

export interface RepoSourceFile {
  /** Path relative to the repo, with `/`. */
  file: string;
  content: string;
}

/**
 * Rule-like files of a repo: `AGENTS.md`, `CLAUDE.md`, Cursor rules, Kiro steering, Copilot instructions. Files ACC writes
 * itself (name starts with `acc-`, or the file says it is managed) are skipped, and the managed block of `AGENTS.md` is
 * cut, so ACC's own rules do not come back as memories.
 */
export function collectRepoSources(repo: string): RepoSourceFile[] {
  const found: RepoSourceFile[] = [];
  const add = (relative: string) => {
    const full = path.join(repo, relative);
    try {
      if (!statSync(full).isFile() || statSync(full).size > MAX_FILE_BYTES) return;
      const content = readFileSync(full, 'utf8');
      if (/managed by (agent-control-center|acc)\b/i.test(content) && !content.includes('acc:begin')) return;
      found.push({ file: relative.replace(/\\/g, '/'), content });
    } catch {
      // Missing or unreadable: not a source.
    }
  };
  for (const file of REPO_FILES) add(file);
  for (const [dir, pattern] of REPO_DIRS) {
    const folder = path.join(/* turbopackIgnore: true */ repo, dir);
    if (!existsSync(/* turbopackIgnore: true */ folder)) continue;
    for (const name of readdirSync(/* turbopackIgnore: true */ folder).sort()) {
      if (name.startsWith('acc-') || !pattern.test(name)) continue;
      add(path.join(/* turbopackIgnore: true */ dir, name));
    }
  }
  return found;
}

/* ------------------------------------------------------------------ parse */

function defaultScope(options: ImportOptions): MemoryScope {
  return options.scope ?? (options.workspace ? 'repo' : 'global');
}

function candidate(
  options: ImportOptions,
  raw: string,
  type: MemoryType | undefined,
  from: string,
  fallbackType: MemoryType,
  extra: Partial<ImportCandidate> = {}
): ImportCandidate | null {
  let cleaned;
  try {
    cleaned = cleanMemoryText(raw, { truncate: true });
  } catch {
    return null;
  }
  const scope = defaultScope(options);
  return {
    text: cleaned.text,
    type: type ?? options.type ?? fallbackType,
    scope,
    workspace: options.workspace ?? null,
    from,
    truncated: cleaned.truncated,
    ...extra,
  };
}

const AGENTMEMORY_TYPES: Record<string, MemoryType> = {
  bug: 'fix',
  fix: 'fix',
  architecture: 'decision',
  decision: 'decision',
  preference: 'convention',
  pattern: 'convention',
  workflow: 'convention',
  convention: 'convention',
  lesson: 'lesson',
  fact: 'fact',
};

interface AgentmemoryRecord {
  id?: string;
  type?: string;
  content?: string;
  title?: string;
  concepts?: string[];
  createdAt?: string;
  isLatest?: boolean;
  project?: string;
}

/** Tell the format from the content and the file name. Throws when the file is none of them. */
export function detectFormat(content: string, fileName?: string): ImportFormat {
  const trimmed = content.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new MemoryError('invalid', `${fileName ?? 'The file'} looks like JSON but does not parse.`);
    }
    if (parsed && typeof parsed === 'object' && (parsed as { format?: string }).format === EXPORT_FORMAT) return 'acc-json';
    const list = Array.isArray(parsed) ? parsed : (parsed as { memories?: unknown }).memories;
    if (Array.isArray(list) && list.every((item) => item && typeof item === 'object' && 'content' in item)) return 'agentmemory';
    throw new MemoryError('invalid', 'This JSON is not an ACC memory export or an agentmemory export.');
  }
  return 'markdown';
}

function parseAccJson(content: string): ImportCandidate[] {
  const data = JSON.parse(content) as MemoryExport;
  if (data.format !== EXPORT_FORMAT || !Array.isArray(data.memories)) throw new MemoryError('invalid', 'Not an ACC memory export.');
  const out: ImportCandidate[] = [];
  for (const record of data.memories) {
    if (!record || typeof record.id !== 'string' || typeof record.text !== 'string' || !isMemoryType(record.type) || !isMemoryScope(record.scope)) continue;
    out.push({
      text: record.text,
      type: record.type,
      scope: record.scope,
      workspace: record.originWorkspace ?? null,
      from: record.id,
      truncated: false,
      record,
    });
  }
  return out;
}

function parseAgentmemory(content: string, options: ImportOptions): ImportCandidate[] {
  const data = JSON.parse(content) as { memories?: AgentmemoryRecord[] } | AgentmemoryRecord[];
  const list = Array.isArray(data) ? data : (data.memories ?? []);
  const out: ImportCandidate[] = [];
  for (const record of list) {
    if (record.isLatest === false) continue;
    const text = record.content ?? record.title;
    if (!text) continue;
    const type = AGENTMEMORY_TYPES[(record.type ?? '').toLowerCase()];
    const workspace = record.project ? path.basename(record.project) : (options.workspace ?? null);
    const scope: MemoryScope = options.scope ?? (workspace ? 'repo' : 'global');
    const built = candidate({ ...options, workspace: workspace ?? undefined, scope }, text, type, record.id ?? 'agentmemory', 'fact', {
      createdAt: record.createdAt,
      entities: record.concepts,
    });
    if (built) out.push(built);
  }
  return out;
}

function parseMarkdown(content: string, options: ImportOptions, from: string, fallback: MemoryType, paragraphs = false): ImportCandidate[] {
  const out: ImportCandidate[] = [];
  for (const item of parseMarkdownItems(content, { paragraphsIfNoBullets: paragraphs })) {
    const built = candidate(options, item.text, item.type, from, fallback);
    if (built) out.push(built);
  }
  return out;
}

/** Items found in `content`. `repo` reads the rule files of the repo at `options.repoPath`. */
export function parseImport(
  content: string,
  options: ImportOptions & { repoPath?: string } = {}
): { format: ImportFormat; candidates: ImportCandidate[]; warnings: string[] } {
  const warnings: string[] = [];
  const format = options.format ?? detectFormat(content, options.fileName);
  const scope = defaultScope(options);
  if (scope === 'repo' && !options.workspace && format !== 'acc-json' && format !== 'agentmemory') {
    throw new MemoryError('invalid', 'Scope repo needs a repo. Pass the repo the memories belong to.');
  }
  let candidates: ImportCandidate[];
  if (format === 'acc-json') candidates = parseAccJson(content);
  else if (format === 'agentmemory') candidates = parseAgentmemory(content, options);
  else if (format === 'repo') {
    if (!options.repoPath) throw new MemoryError('invalid', 'Pass the repo folder to import its rule files from.');
    const files = collectRepoSources(options.repoPath);
    if (files.length === 0) warnings.push('No AGENTS.md, rule or steering files found in this repo.');
    candidates = files.flatMap((file) => parseMarkdown(file.content, options, file.file, options.type ?? 'convention', true));
  } else candidates = parseMarkdown(content, options, options.fileName ?? 'markdown', options.type ?? 'fact');
  const cut = candidates.filter((item) => item.truncated).length;
  if (cut) warnings.push(`${cut} item${cut === 1 ? ' was' : 's were'} longer than 300 characters and cut at a sentence end.`);
  if (candidates.length === 0) warnings.push('Nothing to import was found.');
  return { format, candidates, warnings };
}

/* ------------------------------------------------------------------ plan and apply */

/**
 * Preview: what an import would do, without writing. `create` adds a memory, `merge` folds into one that already says the
 * same (spec §4.4), `skip` is a repeat inside the file, an id that already exists, or text that is too short.
 */
export function planImport(db: AccDatabase, content: string, options: ImportOptions & { repoPath?: string } = {}): ImportPlan {
  const { format, candidates, warnings } = parseImport(content, options);
  const seen = new Map<string, number>();
  const items: ImportPlanItem[] = candidates.map((item) => {
    if (item.record) {
      if (getMemory(db, item.record.id)) return { ...item, action: 'skip' as const, reason: 'already in this database', existingId: item.record.id };
    }
    const key = `${item.type}|${item.scope}|${item.scope === 'repo' ? item.workspace : ''}|${normalizeForMatch(item.text)}`;
    if (seen.has(key) && !item.record) return { ...item, action: 'skip' as const, reason: 'repeated in the file' };
    seen.set(key, 1);
    const same = findDuplicate(db, item.text, item.type, item.scope, item.workspace);
    if (same)
      return { ...item, action: item.record ? ('skip' as const) : ('merge' as const), reason: 'already known', existingId: same.id, existingText: same.text };
    return { ...item, action: 'create' as const };
  });
  const counts = { create: 0, merge: 0, skip: 0 };
  for (const item of items) counts[item.action] += 1;
  return { format, items, warnings, counts };
}

function restoreRecord(db: AccDatabase, record: ExportedMemory): string {
  const sqlite = db.$sqlite;
  sqlite
    .prepare(
      `INSERT INTO memories (id, text, text_norm, type, scope, origin_workspace, status, confidence, strength, count, pinned, stale, conflict, version,
         origin_method, last_used_at, created_at, updated_at, superseded_by, forgotten_at, delete_proposed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
    )
    .run(
      record.id,
      record.text,
      normalizeForMatch(record.text),
      record.type,
      record.scope,
      record.originWorkspace,
      record.status,
      record.confidence,
      record.strength,
      record.count,
      record.pinned ? 1 : 0,
      record.stale ? 1 : 0,
      record.conflict ? 1 : 0,
      record.version,
      record.originMethod,
      record.lastUsedAt,
      record.createdAt,
      record.updatedAt,
      record.supersededBy,
      record.deleteProposedAt
    );
  const version = sqlite.prepare(
    'INSERT OR IGNORE INTO memory_versions (memory_id, version, text, type, scope, changed_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const row of record.versions ?? []) version.run(record.id, row.version, row.text, row.type, row.scope, row.changedBy, row.reason, row.createdAt);
  const sessionExists = sqlite.prepare('SELECT 1 FROM agent_sessions WHERE id = ?');
  const source = sqlite.prepare(
    'INSERT INTO memory_sources (memory_id, session_id, turn_index, event_id, method, expired, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const row of record.sources ?? []) {
    // The session is on another machine or gone: keep the row, lose the link (spec §9).
    const linked = row.sessionId !== null;
    const alive = linked && sessionExists.get(row.sessionId!) !== undefined;
    source.run(record.id, alive ? row.sessionId : null, row.turnIndex, row.eventId, row.method, linked ? (alive ? 0 : 1) : row.expired ? 1 : 0, row.createdAt);
  }
  const entity = sqlite.prepare('INSERT INTO memory_entities (id, kind, name, workspace, meta_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING');
  const link = sqlite.prepare('INSERT OR IGNORE INTO memory_entity_links (memory_id, entity_id) VALUES (?, ?)');
  for (const row of record.entities ?? []) {
    entity.run(row.id, row.kind, row.name, row.workspace, row.meta ? JSON.stringify(row.meta) : null);
    link.run(record.id, row.id);
  }
  reindexMemory(db, record.id);
  return record.id;
}

/**
 * Write a plan. `select` limits it to some items (by index in `plan.items`). Items marked `skip` are never written.
 * One transaction: a failure leaves the database as it was.
 */
export function applyImport(db: AccDatabase, plan: ImportPlan, options: { select?: number[]; label?: string; now?: number } = {}): ImportResult {
  const result: ImportResult = { created: 0, merged: 0, skipped: 0, ids: [] };
  const chosen = options.select ? new Set(options.select) : null;
  inTransaction(db, () => {
    plan.items.forEach((item, index) => {
      if (item.action === 'skip' || (chosen && !chosen.has(index))) {
        result.skipped += 1;
        return;
      }
      if (item.record) {
        // A restored record keeps its id, scores and history. Only records already vetted by the plan reach here.
        restoreRecord(db, item.record);
        result.created += 1;
        result.ids.push(item.record.id);
        return;
      }
      const added = addMemory(db, {
        text: item.text,
        type: item.type,
        scope: item.scope,
        workspace: item.workspace,
        method: 'import',
        entities: item.entities,
        truncate: true,
        reason: `imported from ${item.from}${options.label ? ` (${options.label})` : ''}`,
        now: item.createdAt ? Date.parse(item.createdAt) || options.now : options.now,
      });
      if (added.action === 'created') result.created += 1;
      else result.merged += 1;
      result.ids.push(added.memory.id);
    });
  });
  return result;
}

/** Preview and commit in one call, for callers that already showed the preview. */
export function importMemories(
  db: AccDatabase,
  content: string,
  options: ImportOptions & { repoPath?: string; select?: number[] } = {}
): { plan: ImportPlan; result: ImportResult } {
  const plan = planImport(db, content, options);
  return { plan, result: applyImport(db, plan, { select: options.select, label: options.fileName }) };
}
