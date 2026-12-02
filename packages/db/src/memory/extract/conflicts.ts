import type { AccDatabase } from '../../client.js';
import { ftsQuery, isNegative, similarity, tokenize } from '../text.js';
import { addMemory, approveMemory, getMemory, inTransaction, mergeMemories, reindexMemory } from '../store.js';
import type { MemoryRow } from '../types.js';
import type { AddMemoryInput } from '../store.js';
import { nearestMemories, vectorOf } from '../vector/vec.js';

/*
 * Duplicates and contradictions (docs/spec-memory.md §4.4). ACC settles the clear cases itself; the unclear ones go to an
 * LLM judge, or to the review queue when no LLM is available. Nothing is ever overwritten: a memory that clashes with an
 * active one waits as `pending` with a conflict mark, and only a person's approval supersedes the old one.
 */

/** Words that name an action or a modality, not the thing the memory is about. */
const NEGATION_WORDS = [
  'not',
  'no',
  'never',
  'cannot',
  'without',
  'avoid',
  'stop',
  'dont',
  'doesnt',
  'isnt',
  'arent',
  'shouldnt',
  'wont',
  'cant',
  'remove',
  'removed',
  'drop',
  'dropped',
  'delete',
  'deleted',
  'disable',
  'disabled',
  'deprecate',
  'deprecated',
  'ban',
  'banned',
  'forbid',
  'forbidden',
  'khong',
  'chang',
  'chu',
  'bo',
  'ngung',
  'tranh',
  'cam',
  'tat',
  'xoa',
  'loai',
];

const GENERIC_WORDS = [
  'use',
  'using',
  'used',
  'dung',
  'enable',
  'enabled',
  'add',
  'added',
  'bat',
  'them',
  'should',
  'must',
  'always',
  'nen',
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'when',
  'then',
  'than',
  'are',
  'was',
  'were',
  'has',
  'have',
  'will',
  'can',
  'repo',
  'code',
  'cho',
  'cua',
  'va',
  'la',
  'de',
  'khi',
  'cac',
  'mot',
  'nhung',
  'trong',
  'thi',
  'duoc',
  'nay',
  'do',
  'vi',
  'nhu',
  'only',
  'any',
  'all',
  'but',
  'because',
  'instead',
  'also',
  'you',
  'our',
  'your',
  'not',
  'failed',
  'passed',
  'after',
  'editing',
  'edited',
  'command',
  'about',
  'which',
  'these',
  'those',
];

const NOISE = new Set([...NEGATION_WORDS, ...GENERIC_WORDS]);

/** The words that say what the memory is about: folded, 3+ letters, without modal and negation words. */
export function subjectTokens(text: string): string[] {
  return [...new Set(tokenize(text).filter((word) => word.length >= 3 && !NOISE.has(word) && !/^\d+$/.test(word)))];
}

export interface Overlap {
  shared: string[];
  /** shared / size of the smaller subject. */
  ratio: number;
}

export function overlapOf(a: string, b: string): Overlap {
  const left = subjectTokens(a);
  const right = new Set(subjectTokens(b));
  const shared = left.filter((word) => right.has(word));
  const smaller = Math.min(left.length, right.size);
  return { shared, ratio: smaller === 0 ? 0 : shared.length / smaller };
}

/** The two sentences are about the same thing: two shared subject words, or one specific one that covers the shorter text. */
export function sameSubject(overlap: Overlap): boolean {
  if (overlap.shared.length === 0 || overlap.ratio < 0.5) return false;
  return overlap.shared.length >= 2 || overlap.shared[0]!.length >= 4;
}

export { isNegative };

/** Same subject and opposite polarity: "use X" against "do not use X", "enable X" against "disable X". */
export function contradicts(a: string, b: string): boolean {
  return isNegative(a) !== isNegative(b) && sameSubject(overlapOf(a, b));
}

/* ------------------------------------------------------------------ candidates */

export interface RelatedMemory {
  memory: MemoryRow;
  similarity: number;
  overlap: Overlap;
  sharedEntities: number;
  /** Cosine similarity of the two stored vectors, when both memories are embedded. */
  cosine?: number;
}

const RELATED_LIMIT = 30;
/**
 * Two memories this close by meaning are worth a second look even when they share no words (a paraphrase, another language).
 * On real memories 0.97 and up were paraphrases of one fact; 0.90 to 0.94 were only the same topic.
 */
export const NEAR_COSINE = 0.95;
const NEAR_LIMIT = 8;

/** Live memories close to this one by words and entities. FTS narrows the field; the rest is decided in code. */
export function relatedMemories(db: AccDatabase, memory: MemoryRow, statuses: string[] = ['active', 'pending']): RelatedMemory[] {
  const sqlite = db.$sqlite;
  const query = ftsQuery(subjectTokens(memory.text).slice(0, 12).join(' '));
  const marks = statuses.map(() => '?').join(', ');
  const rows = query
    ? (sqlite
        .prepare(
          `SELECT m.id FROM memory_fts JOIN memories m ON m.rowid = memory_fts.rowid
            WHERE memory_fts MATCH ? AND m.id != ? AND m.status IN (${marks})
            ORDER BY bm25(memory_fts, 1.0, 0.5) LIMIT ${RELATED_LIMIT}`
        )
        .all(query, memory.id, ...statuses) as { id: string }[])
    : [];
  // Extra signal: neighbours by meaning, from the vector stored for this memory (no model needed here).
  const cosines = new Map<string, number>();
  const own = vectorOf(db, memory.id);
  if (own) {
    for (const hit of nearestMemories(db, own, NEAR_LIMIT + 1)) {
      if (hit.memoryId === memory.id || hit.cosine < NEAR_COSINE) continue;
      cosines.set(hit.memoryId, hit.cosine);
      if (!rows.some((row) => row.id === hit.memoryId)) rows.push({ id: hit.memoryId });
    }
  }
  if (rows.length === 0) return [];
  const sharedEntities = sqlite.prepare(
    'SELECT COUNT(*) AS n FROM memory_entity_links a JOIN memory_entity_links b ON a.entity_id = b.entity_id WHERE a.memory_id = ? AND b.memory_id = ?'
  );
  const out: RelatedMemory[] = [];
  for (const row of rows) {
    const other = getMemory(db, row.id);
    if (!other) continue;
    // A repo memory of another repo says nothing about this one, unless one of the two is global.
    if (other.scope === 'repo' && memory.scope === 'repo' && other.originWorkspace !== memory.originWorkspace) continue;
    if (!statuses.includes(other.status)) continue;
    out.push({
      ...(cosines.has(row.id) ? { cosine: cosines.get(row.id) } : {}),
      memory: other,
      similarity: similarity(memory.text, other.text),
      overlap: overlapOf(memory.text, other.text),
      sharedEntities: Number((sharedEntities.get(memory.id, other.id) as { n: number }).n),
    });
  }
  return out;
}

export type Verdict = 'duplicate' | 'supplement' | 'replace' | 'unrelated';

export interface AmbiguousPair {
  newId: string;
  oldId: string;
  newText: string;
  oldText: string;
}

export interface ConflictScan {
  /** Contradictions ACC settled by itself: the new memory now waits for a person. */
  contradictions: number;
  /** Pairs that need an LLM (or a person). */
  ambiguous: AmbiguousPair[];
}

const MAX_AMBIGUOUS_PER_MEMORY = 3;

function pairKnown(db: AccDatabase, a: string, b: string): boolean {
  return Boolean(
    db.$sqlite.prepare('SELECT 1 AS hit FROM memory_conflicts WHERE (new_id = ? AND old_id = ?) OR (new_id = ? AND old_id = ?) LIMIT 1').get(a, b, b, a)
  );
}

/** Put the new memory on hold against an older one. Idempotent per pair. */
export function markConflict(db: AccDatabase, newId: string, oldId: string, kind: 'contradiction' | 'replace', reason: string, now: number = Date.now()): void {
  const at = new Date(now).toISOString();
  inTransaction(db, () => {
    db.$sqlite
      .prepare(
        `INSERT INTO memory_conflicts (new_id, old_id, kind, status, reason, created_at) VALUES (?, ?, ?, 'open', ?, ?)
         ON CONFLICT (new_id, old_id) DO UPDATE SET kind = excluded.kind, status = 'open', reason = excluded.reason, resolved_at = NULL`
      )
      .run(newId, oldId, kind, reason, at);
    db.$sqlite.prepare("UPDATE memories SET status = 'pending', conflict = 1, updated_at = ? WHERE id = ? AND status IN ('active', 'pending')").run(at, newId);
    reindexMemory(db, newId);
  });
}

/**
 * Compare one new memory with what is already known. Exact and near duplicates are folded when the memory is added, so
 * what is left is: contradictions with an active memory (settled here, no LLM) and pairs about the same thing worded
 * differently (returned, for a judge).
 */
export function scanNewMemory(db: AccDatabase, id: string, now: number = Date.now()): ConflictScan {
  const memory = getMemory(db, id);
  const scan: ConflictScan = { contradictions: 0, ambiguous: [] };
  if (!memory || (memory.status !== 'active' && memory.status !== 'pending')) return scan;
  const candidates = relatedMemories(db, memory).filter((candidate) => !pairKnown(db, memory.id, candidate.memory.id));
  const undecided: RelatedMemory[] = [];
  for (const candidate of candidates) {
    if (candidate.memory.status === 'active' && contradicts(memory.text, candidate.memory.text)) {
      markConflict(db, memory.id, candidate.memory.id, 'contradiction', 'The new memory says the opposite of an active one.', now);
      scan.contradictions += 1;
      continue;
    }
    const alike =
      candidate.similarity < 0.8 &&
      (candidate.overlap.shared.length >= 3 || (candidate.overlap.shared.length >= 2 && candidate.overlap.ratio >= 0.6) || candidate.sharedEntities > 0);
    const byMeaning = (candidate.cosine ?? 0) >= NEAR_COSINE && candidate.similarity < 0.8;
    if ((alike && candidate.overlap.shared.length >= 1) || byMeaning) undecided.push(candidate);
  }
  undecided.sort((a, b) => b.overlap.ratio - a.overlap.ratio || b.similarity - a.similarity);
  for (const candidate of undecided.slice(0, MAX_AMBIGUOUS_PER_MEMORY)) {
    scan.ambiguous.push({ newId: memory.id, oldId: candidate.memory.id, newText: memory.text, oldText: candidate.memory.text });
  }
  return scan;
}

/**
 * Pairs that only the vectors see: the new memory and an older one are `NEAR_COSINE` close by meaning but the words did not
 * bring them together (a paraphrase, another language). Returned for a judge, like the lexical pairs of `scanNewMemory`, which
 * is not run again here. Nothing is returned for a memory the rules wrote from the repo (stack, commands, layout).
 */
export function scanByMeaning(db: AccDatabase, id: string): AmbiguousPair[] {
  const memory = getMemory(db, id);
  if (!memory || (memory.status !== 'active' && memory.status !== 'pending') || memory.originMethod === 'auto-rule') return [];
  return relatedMemories(db, memory)
    .filter(
      (candidate) =>
        (candidate.cosine ?? 0) >= NEAR_COSINE &&
        candidate.similarity < 0.8 &&
        candidate.memory.originMethod !== 'auto-rule' &&
        !pairKnown(db, memory.id, candidate.memory.id)
    )
    .sort((a, b) => (b.cosine ?? 0) - (a.cosine ?? 0))
    .slice(0, MAX_AMBIGUOUS_PER_MEMORY)
    .map((candidate) => ({ newId: memory.id, oldId: candidate.memory.id, newText: memory.text, oldText: candidate.memory.text }));
}

/**
 * Record what a judge said about a pair. `duplicate` folds the new memory into the old; `supplement` keeps both;
 * `replace` holds the new one for review; `unrelated` closes the question. A `null` verdict (no LLM, or no answer)
 * leaves the pair in the "needs review" queue.
 */
export function settlePair(db: AccDatabase, pair: AmbiguousPair, verdict: Verdict | null, now: number = Date.now()): void {
  const at = new Date(now).toISOString();
  if (verdict === 'replace') {
    markConflict(db, pair.newId, pair.oldId, 'replace', 'The judge found that the new memory replaces the old one.', now);
    db.$sqlite.prepare("UPDATE memory_conflicts SET verdict = 'replace' WHERE new_id = ? AND old_id = ?").run(pair.newId, pair.oldId);
    return;
  }
  inTransaction(db, () => {
    if (verdict === null) {
      db.$sqlite
        .prepare("INSERT OR IGNORE INTO memory_conflicts (new_id, old_id, kind, status, reason, created_at) VALUES (?, ?, 'review', 'open', ?, ?)")
        .run(pair.newId, pair.oldId, 'These look related, but no LLM was available to say whether they agree.', at);
      return;
    }
    db.$sqlite
      .prepare(
        "INSERT OR IGNORE INTO memory_conflicts (new_id, old_id, kind, status, verdict, reason, created_at, resolved_at) VALUES (?, ?, 'review', 'resolved', ?, ?, ?, ?)"
      )
      .run(pair.newId, pair.oldId, verdict, `The judge said ${verdict}.`, at, at);
    db.$sqlite
      .prepare("UPDATE memory_conflicts SET status = 'resolved', verdict = ?, resolved_at = ? WHERE new_id = ? AND old_id = ? AND status = 'open'")
      .run(verdict, at, pair.newId, pair.oldId);
    if (verdict === 'duplicate') {
      const keep = getMemory(db, pair.oldId);
      const drop = getMemory(db, pair.newId);
      if (keep && drop && keep.id === drop.id) return;
      if (keep && drop && (keep.status === 'active' || keep.status === 'pending') && drop.status !== 'forgotten' && drop.status !== 'superseded') {
        mergeMemories(db, keep.id, drop.id, { by: 'llm', reason: 'judged a duplicate', now });
      }
    }
  });
}

/* ------------------------------------------------------------------ the review queue */

export interface ConflictView {
  id: number;
  kind: 'contradiction' | 'replace' | 'review';
  reason: string | null;
  createdAt: string;
  newer: MemoryRow;
  older: MemoryRow;
}

/** Open pairs where both memories are still live. */
export function listOpenConflicts(db: AccDatabase): ConflictView[] {
  const rows = db.$sqlite
    .prepare("SELECT id, new_id, old_id, kind, reason, created_at FROM memory_conflicts WHERE status = 'open' ORDER BY created_at DESC, id DESC")
    .all() as {
    id: number;
    new_id: string;
    old_id: string;
    kind: ConflictView['kind'];
    reason: string | null;
    created_at: string;
  }[];
  const live = new Set(['active', 'pending']);
  const out: ConflictView[] = [];
  for (const row of rows) {
    const newer = getMemory(db, row.new_id);
    const older = getMemory(db, row.old_id);
    if (!newer || !older || !live.has(newer.status) || !live.has(older.status)) continue;
    out.push({ id: row.id, kind: row.kind, reason: row.reason, createdAt: row.created_at, newer, older });
  }
  return out;
}

export interface PruneOptions {
  /** Only pairs of these kinds. Default: all three. */
  kinds?: ConflictView['kind'][];
  /** Count and list the pairs, change nothing. */
  dryRun?: boolean;
  now?: number;
}

export interface PruneResult {
  dryRun: boolean;
  /** Pairs closed (or that would be), by kind. */
  closed: Record<ConflictView['kind'], number>;
  total: number;
  /** Open pairs where both memories are still live: left alone. */
  kept: number;
  /** Newer memories whose `conflict` flag was cleared because no open pair of theirs is left. */
  unflagged: number;
}

/**
 * One-off maintenance: close the open pairs where one memory is no longer live (archived, superseded, forgotten or gone). Nobody
 * can decide such a pair any more, and it only keeps the "pairs to compare" queue and `acc memory doctor` full. A pair where both
 * memories are active or pending is never touched. A closed pair gets the verdict `stale`. A live newer memory that is left with
 * no open pair loses its `conflict` flag; its status does not change.
 */
export function pruneStaleConflicts(db: AccDatabase, options: PruneOptions = {}): PruneResult {
  const kinds = new Set(options.kinds ?? ['contradiction', 'replace', 'review']);
  const live = new Set(['active', 'pending']);
  const rows = db.$sqlite.prepare("SELECT id, new_id, old_id, kind FROM memory_conflicts WHERE status = 'open'").all() as {
    id: number;
    new_id: string;
    old_id: string;
    kind: ConflictView['kind'];
  }[];
  const result: PruneResult = { dryRun: options.dryRun === true, closed: { contradiction: 0, replace: 0, review: 0 }, total: 0, kept: 0, unflagged: 0 };
  const stale: { id: number; newId: string; kind: ConflictView['kind'] }[] = [];
  for (const row of rows) {
    const newer = getMemory(db, row.new_id);
    const older = getMemory(db, row.old_id);
    if (newer && older && live.has(newer.status) && live.has(older.status)) {
      result.kept += 1;
      continue;
    }
    if (!kinds.has(row.kind)) continue;
    stale.push({ id: row.id, newId: row.new_id, kind: row.kind });
  }
  for (const item of stale) result.closed[item.kind] += 1;
  result.total = stale.length;
  if (options.dryRun || stale.length === 0) return result;
  const at = new Date(options.now ?? Date.now()).toISOString();
  inTransaction(db, () => {
    const close = db.$sqlite.prepare(
      "UPDATE memory_conflicts SET status = 'resolved', verdict = COALESCE(verdict, 'stale'), resolved_at = ? WHERE id = ? AND status = 'open'"
    );
    for (const item of stale) close.run(at, item.id);
    for (const newId of new Set(stale.map((item) => item.newId))) {
      const left = db.$sqlite.prepare("SELECT COUNT(*) AS n FROM memory_conflicts WHERE new_id = ? AND status = 'open'").get(newId) as { n: number };
      if (left.n > 0) continue;
      const changed = db.$sqlite
        .prepare("UPDATE memories SET conflict = 0, updated_at = ? WHERE id = ? AND conflict = 1 AND status IN ('active', 'pending')")
        .run(at, newId);
      if (Number(changed.changes) > 0) {
        result.unflagged += 1;
        reindexMemory(db, newId);
      }
    }
  });
  return result;
}

export function countOpenConflicts(db: AccDatabase): number {
  return listOpenConflicts(db).length;
}

export type Resolution = 'replace' | 'keep-both' | 'keep-old' | 'merge';

/**
 * Settle one open pair. `replace`: the newer memory is approved and the older becomes superseded. `keep-both`: both stay
 * and the pair is closed. `keep-old`: the newer memory is rejected (archived). `merge`: the newer is folded into the older.
 */
export function resolveConflict(db: AccDatabase, conflictId: number, resolution: Resolution, now: number = Date.now()): void {
  const row = db.$sqlite.prepare("SELECT new_id, old_id, kind FROM memory_conflicts WHERE id = ? AND status = 'open'").get(conflictId) as
    { new_id: string; old_id: string; kind: string } | undefined;
  if (!row) return;
  const at = new Date(now).toISOString();
  inTransaction(db, () => {
    if (resolution === 'replace') {
      // `approveMemory` supersedes the older memory of every open contradiction or replace pair of this memory. A review
      // pair has no such effect, so make this one count as a replacement first.
      db.$sqlite.prepare("UPDATE memory_conflicts SET kind = 'replace' WHERE id = ?").run(conflictId);
      approveMemory(db, row.new_id, { by: 'user', now, reason: 'approved from the review queue' });
    } else if (resolution === 'keep-old') {
      db.$sqlite
        .prepare("UPDATE memories SET status = 'archived', conflict = 0, updated_at = ? WHERE id = ? AND status IN ('pending', 'active')")
        .run(at, row.new_id);
      reindexMemory(db, row.new_id);
    } else if (resolution === 'merge') {
      const keep = getMemory(db, row.old_id);
      const drop = getMemory(db, row.new_id);
      if (keep && drop) mergeMemories(db, keep.id, drop.id, { by: 'user', reason: 'merged from the review queue', now });
    } else {
      const left = db.$sqlite
        .prepare("SELECT COUNT(*) AS n FROM memory_conflicts WHERE new_id = ? AND status = 'open' AND id != ?")
        .get(row.new_id, conflictId) as { n: number };
      // Keeping both is an approval of the newer one, unless other pairs of it are still open.
      if (left.n === 0)
        db.$sqlite
          .prepare(
            "UPDATE memories SET conflict = 0, status = CASE WHEN status = 'pending' THEN 'active' ELSE status END, confidence = MAX(confidence, 0.9), updated_at = ? WHERE id = ?"
          )
          .run(at, row.new_id);
      reindexMemory(db, row.new_id);
    }
    db.$sqlite
      .prepare("UPDATE memory_conflicts SET status = 'resolved', verdict = COALESCE(verdict, ?), resolved_at = ? WHERE id = ?")
      .run(resolution === 'keep-both' ? 'supplement' : resolution === 'merge' ? 'duplicate' : resolution, at, conflictId);
  });
}

export interface CheckedAdd {
  action: 'created' | 'merged';
  memory: MemoryRow;
  truncated: boolean;
  /** Contradictions with an active memory settled on the spot. */
  contradictions: number;
  /** Pairs now waiting in the "needs review" queue. */
  review: number;
}

/**
 * Add a memory and compare it with what is known: the entry point for everything written outside an extraction run (an
 * agent's `memory_save`, `acc memory add`, the dashboard form). A clear contradiction holds the memory as pending; related
 * but unclear pairs go to the review queue, since none of these paths has an LLM to ask.
 */
export function addMemoryChecked(db: AccDatabase, input: AddMemoryInput): CheckedAdd {
  const added = addMemory(db, input);
  if (added.action === 'merged') return { ...added, contradictions: 0, review: 0 };
  const scan = scanNewMemory(db, added.memory.id, input.now);
  for (const pair of scan.ambiguous) settlePair(db, pair, null, input.now);
  return { ...added, memory: getMemory(db, added.memory.id) ?? added.memory, contradictions: scan.contradictions, review: scan.ambiguous.length };
}
