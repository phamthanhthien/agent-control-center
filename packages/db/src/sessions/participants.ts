import { capText, cutBytes, redactText } from '@acc/hooks-runtime';
import type { AccDatabase } from '../client.js';
import { readSessionContent } from './content.js';
import { handoffOfSession } from './handoff.js';

/*
 * Multi-agent sessions. One ACC session (a row of agent_sessions) can have several agents that answer in turn in the same folder.
 * `session_participants` says who took part and what each one has already seen. When a message goes to an agent that missed turns,
 * the handoff block below is put in front of it: the agents do not share memory, so ACC brings the receiving one up to date.
 */

export interface ParticipantRow {
  sessionId: string;
  /** The agent the person picked (`kiro`, `cursor`, `claude`, ...). */
  agentId: string;
  model: string | null;
  /** The ACC session id while an agent process serves this participant. Null when it is not running. */
  hostSessionId: string | null;
  nativeId: string | null;
  joinedAt: string;
  /** Event seq the agent had reached when its latest turn began. Turns that started after it are the ones it has not seen. */
  lastTurnSeq: number;
}

interface ParticipantDbRow {
  session_id: string;
  agent_id: string;
  model: string | null;
  host_session_id: string | null;
  native_id: string | null;
  joined_at: string;
  last_turn_seq: number;
}

const toParticipant = (row: ParticipantDbRow): ParticipantRow => ({
  sessionId: row.session_id,
  agentId: row.agent_id,
  model: row.model,
  hostSessionId: row.host_session_id,
  nativeId: row.native_id,
  joinedAt: row.joined_at,
  lastTurnSeq: row.last_turn_seq,
});

export function listParticipants(db: AccDatabase, sessionId: string): ParticipantRow[] {
  return (
    db.$sqlite.prepare('SELECT * FROM session_participants WHERE session_id = ? ORDER BY joined_at, agent_id').all(sessionId) as unknown as ParticipantDbRow[]
  ).map(toParticipant);
}

/**
 * Record that an agent takes part in a session, or takes part again with a new agent process. A new `nativeId` means a new ACP
 * session with an empty memory, so the agent's `last_turn_seq` goes back to 0 and it gets every turn in its next handoff.
 */
export function registerParticipant(
  db: AccDatabase,
  input: { sessionId: string; agentId: string; model: string | null; hostSessionId: string | null; nativeId: string | null; now?: number }
): void {
  const at = new Date(input.now ?? Date.now()).toISOString();
  db.$sqlite
    .prepare(
      `INSERT INTO session_participants (session_id, agent_id, model, host_session_id, native_id, joined_at, last_turn_seq) VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT (session_id, agent_id) DO UPDATE SET
         last_turn_seq = CASE WHEN COALESCE(session_participants.native_id, '') = COALESCE(excluded.native_id, '') THEN session_participants.last_turn_seq ELSE 0 END,
         model = COALESCE(excluded.model, session_participants.model),
         host_session_id = excluded.host_session_id,
         native_id = excluded.native_id`
    )
    .run(input.sessionId, input.agentId, input.model, input.hostSessionId, input.nativeId, at);
}

/** The agent starts a turn at event `seq`: everything before it is known to the agent (the handoff was built just before). */
export function markParticipantSeen(db: AccDatabase, sessionId: string, agentId: string, seq: number): void {
  db.$sqlite
    .prepare('UPDATE session_participants SET last_turn_seq = MAX(last_turn_seq, ?) WHERE session_id = ? AND agent_id = ?')
    .run(seq, sessionId, agentId);
}

/* ------------------------------------------------------------------------------------------------ handoff block */

/** The whole block, in bytes. A handoff that does not fit is cut, never sent whole. */
export const HANDOFF_BLOCK_CAP = 8192;
/** The last two missed turns are given in full, up to this many bytes together. */
export const HANDOFF_FULL_CAP = 4096;
const FULL_TURNS = 2;
const GOAL_CAP = 300;
const SUMMARY_PROMPT = 120;
const SUMMARY_REPLY = 240;
const MAX_FILES = 30;

/** One turn the receiving agent has not seen. */
export interface HandoffTurn {
  /** The turn number in the session, 1-based. */
  n: number;
  /** The event seq the turn started at. */
  seq: number;
  agent: string;
  model: string | null;
  prompt: string;
  reply: string;
  /** How the turn ended (`end_turn`, `cancelled`, ...). Null while it runs or when it failed. */
  reason: string | null;
  /** Files the turn edited, relative to the session folder. */
  files: string[];
}

export interface HandoffInput {
  /** The agent that receives the block. */
  toAgent: string;
  goal: string;
  turns: HandoffTurn[];
  /** Files changed in the session so far. */
  files: string[];
  /** Open or refused permission cards, one line each. */
  notes: string[];
  /** What an agent saved with `save_handoff` for this thread, when it did. */
  brief?: string;
  /** Display names by agent id. An id without one shows with a capital letter. */
  labels?: Record<string, string>;
  instruction?: string;
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number): string => {
  const one = flat(text);
  return one.length > max ? `${one.slice(0, Math.max(0, max - 1))}…` : one;
};

const labelOf = (agent: string, labels?: Record<string, string>): string => labels?.[agent] ?? agent.charAt(0).toUpperCase() + agent.slice(1);

function who(turn: HandoffTurn, labels?: Record<string, string>): string {
  return `${labelOf(turn.agent, labels)}${turn.model ? ` (${turn.model})` : ''}`;
}

function summaryLine(turn: HandoffTurn, labels?: Record<string, string>): string {
  const files = turn.files.length > 0 ? ` Files: ${turn.files.slice(0, 5).join(', ')}${turn.files.length > 5 ? ` +${turn.files.length - 5}` : ''}.` : '';
  const reply = turn.reply ? ` -> ${clip(turn.reply, SUMMARY_REPLY)}` : turn.reason === 'cancelled' ? ' -> cancelled' : '';
  return `- #${turn.n} ${who(turn, labels)}: "${clip(turn.prompt, SUMMARY_PROMPT)}"${reply}${files}`;
}

/** The last turns in full, sharing `budget` bytes. A turn that does not fit is cut and says so. */
function fullTurns(turns: HandoffTurn[], budget: number, labels?: Record<string, string>): string[] {
  const out: string[] = [];
  let left = budget;
  // Newest first, so a short budget keeps the turn the receiving agent most needs.
  for (const turn of [...turns].reverse()) {
    const head = `#${turn.n} ${who(turn, labels)} asked: ${flat(turn.prompt)}\nReply: `;
    const room = Math.max(0, left - Buffer.byteLength(head) - 40);
    const reply = turn.reply.trim() || '(no reply)';
    const fits = Buffer.byteLength(reply) <= room;
    const text = `${head}${fits ? reply : `${cutBytes(reply, room)}\n[truncated]`}`;
    out.unshift(text);
    left -= Buffer.byteLength(text) + 1;
    if (left <= 80) break;
  }
  return out;
}

/**
 * The text put in front of a message for an agent that missed turns: the goal, the turns it has not seen (older ones as one line
 * each, the last two in full), the files changed so far and the open permission notes. Empty when the agent missed nothing.
 * Pure. The block never goes over `HANDOFF_BLOCK_CAP` bytes: the oldest one-line summaries go first.
 */
export function buildHandoffBlock(input: HandoffInput, cap = HANDOFF_BLOCK_CAP): string {
  if (input.turns.length === 0) return '';
  const { labels } = input;
  const turns = [...input.turns].sort((a, b) => a.n - b.n);
  const full = turns.slice(-FULL_TURNS);
  const older = turns.slice(0, Math.max(0, turns.length - FULL_TURNS));
  const head = [
    `[ACC handoff] You are ${labelOf(input.toAgent, labels)}. Other agents worked in this folder before you in the same ACC session, and you do not remember what they did. Read this first.`,
    `Goal: ${clip(input.goal || '(not stated)', GOAL_CAP)}`,
    ...(input.brief ? [`Saved brief: ${clip(input.brief, 400)}`] : []),
  ];
  const tail: string[] = [];
  if (input.files.length > 0)
    tail.push(
      `Files changed in this session (${input.files.length}): ${input.files.slice(0, MAX_FILES).join(', ')}${input.files.length > MAX_FILES ? ` +${input.files.length - MAX_FILES} more` : ''}`
    );
  if (input.notes.length > 0) tail.push(`Open permission notes:\n${input.notes.map((note) => `- ${clip(note, 200)}`).join('\n')}`);
  tail.push('[end of ACC handoff]');

  const fullBlock = fullTurns(full, HANDOFF_FULL_CAP, labels);
  const fixed = [...head, ...tail, `Last ${full.length} turn${full.length === 1 ? '' : 's'} in full:`, ...fullBlock].join('\n');
  // What is left of the cap goes to the one-line summaries of the older turns, newest first.
  let room = cap - Buffer.byteLength(fixed) - 80;
  const kept: string[] = [];
  for (let i = older.length - 1; i >= 0; i--) {
    const line = summaryLine(older[i]!, labels);
    const size = Buffer.byteLength(line) + 1;
    if (size > room) break;
    kept.unshift(line);
    room -= size;
  }
  const dropped = older.length - kept.length;
  const middle = [
    ...(older.length > 0 ? [`Earlier turns you have not seen (${older.length}):`] : []),
    ...(dropped > 0 ? [`- ... ${dropped} older turn${dropped === 1 ? '' : 's'} not listed`] : []),
    ...kept,
  ];
  const block = [...head, ...middle, `Last ${full.length} turn${full.length === 1 ? '' : 's'} in full:`, ...fullBlock, ...tail].join('\n');
  // A very long goal or file list could still push it over: cut as the last resort.
  return Buffer.byteLength(block) <= cap ? block : `${cutBytes(block, cap - 40)}\n[truncated]`;
}

/** The message an agent receives: the handoff block, then what the person wrote. */
export function composeHandoffPrompt(block: string, text: string): string {
  return block ? `${block}\n\nYour task:\n${text}` : text;
}

/* -------------------------------------------------------------------------------------------- collect from the db */

interface EventRow {
  id: string;
  seq: number;
  type: string;
  agent_id: string | null;
  path: string | null;
  meta_json: string | null;
}

const meta = (raw: string | null): Record<string, unknown> => {
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const turnNumber = (key: string): number | null => {
  const hit = /^a(\d+)$/.exec(key);
  return hit ? Number(hit[1]) : null;
};

/**
 * What `toAgent` has not seen of a session: the turns other agents ran after the point it had reached, with their prompts and
 * replies (from the stored content), the files of the session, and the permission cards that still matter. Null when it has
 * missed nothing. `files` adds paths the caller read from git, which the recorded edits do not always show.
 */
export function collectHandoff(
  db: AccDatabase,
  accHome: string,
  sessionId: string,
  toAgent: string,
  extra: { files?: string[]; labels?: Record<string, string> } = {}
): HandoffInput | null {
  const sqlite = db.$sqlite;
  const session = sqlite.prepare('SELECT target_id AS target, title FROM agent_sessions WHERE id = ?').get(sessionId) as
    { target: string; title: string | null } | undefined;
  if (!session) return null;
  const people = listParticipants(db, sessionId);
  const mine = people.find((row) => row.agentId === toAgent);
  const seen = mine?.lastTurnSeq ?? 0;
  const first = people[0]?.agentId ?? session.target;
  const events = sqlite
    .prepare(
      "SELECT id, seq, type, agent_id, path, meta_json FROM agent_events WHERE session_id = ? AND type IN ('turn.start', 'turn.stop', 'turn.error', 'agent.reply', 'file.edit') ORDER BY seq"
    )
    .all(sessionId) as unknown as EventRow[];

  interface Draft {
    n: number;
    seq: number;
    startId: string;
    agent: string;
    model: string | null;
    replyIds: string[];
    reason: string | null;
    files: string[];
  }
  const drafts = new Map<string, Draft>();
  let firstStartId: string | null = null;
  for (const event of events) {
    const m = meta(event.meta_json);
    const key = typeof m.turn === 'string' ? m.turn : null;
    if (event.type === 'turn.start' && key) {
      const n = turnNumber(key);
      if (n === null) continue;
      firstStartId ??= event.id;
      drafts.set(key, {
        n,
        seq: event.seq,
        startId: event.id,
        agent: event.agent_id ?? (typeof m.agent === 'string' ? m.agent : first),
        model: typeof m.model === 'string' ? m.model : null,
        replyIds: [],
        reason: null,
        files: [],
      });
      continue;
    }
    const draft = key ? drafts.get(key) : undefined;
    if (!draft) continue;
    if (event.type === 'agent.reply') draft.replyIds.push(event.id);
    else if (event.type === 'file.edit' && event.path) {
      if (!draft.files.includes(event.path)) draft.files.push(event.path);
    } else if (event.type === 'turn.stop') draft.reason = typeof m.reason === 'string' ? m.reason : 'end_turn';
    else if (event.type === 'turn.error') draft.reason = null;
  }
  const missed = [...drafts.values()].filter((draft) => draft.agent !== toAgent && draft.seq > seen);
  if (missed.length === 0) return null;

  const wanted = new Set<string>(missed.flatMap((draft) => [draft.startId, ...draft.replyIds]));
  if (firstStartId) wanted.add(firstStartId);
  const texts = new Map<string, string>();
  for (const record of readSessionContent(db, accHome, sessionId, { eventIds: wanted })) {
    if (!record.eid || !record.text) continue;
    if (record.kind === 'prompt' || record.kind === 'reply')
      texts.set(record.eid, texts.has(record.eid) ? `${texts.get(record.eid)}\n${record.text}` : record.text);
  }

  const turns: HandoffTurn[] = missed.map((draft) => ({
    n: draft.n,
    seq: draft.seq,
    agent: draft.agent,
    model: draft.model,
    prompt: texts.get(draft.startId) ?? '',
    reply: draft.replyIds
      .map((id) => texts.get(id))
      .filter((text): text is string => Boolean(text))
      .join('\n\n'),
    reason: draft.reason,
    files: draft.files,
  }));

  const recorded = (
    sqlite.prepare('SELECT path FROM agent_session_files WHERE session_id = ? ORDER BY last_at DESC, path').all(sessionId) as { path: string }[]
  ).map((row) => row.path);
  const files = [...new Set([...recorded, ...(extra.files ?? [])])];

  const brief = handoffOfSession(db, sessionId)?.narrative;
  const goal = brief?.goal ?? (firstStartId ? texts.get(firstStartId) : undefined) ?? session.title ?? '';
  const briefText = [brief?.done ? `done: ${brief.done}` : '', brief?.next ? `next: ${brief.next}` : ''].filter(Boolean).join('; ');

  const cards = sqlite
    .prepare(
      "SELECT title, detail, status, agent_id AS agent FROM acp_permissions WHERE session_id = ? AND (status = 'pending' OR status = 'rejected') AND decided_by IS NOT 'read-only' ORDER BY requested_at DESC LIMIT 6"
    )
    .all(sessionId) as { title: string; detail: string | null; status: string; agent: string | null }[];
  const notes = cards.reverse().map((card) => {
    const name = labelOf(card.agent ?? first, extra.labels);
    const what = redactText(card.detail && !card.title.includes(card.detail) ? `${card.title} (${card.detail})` : card.title);
    return card.status === 'pending' ? `${name} is waiting for approval: ${what}` : `${name} was refused: ${what}`;
  });

  return {
    toAgent,
    goal: capText(redactText(goal), GOAL_CAP * 2),
    turns,
    files,
    notes,
    ...(briefText ? { brief: briefText } : {}),
    ...(extra.labels ? { labels: extra.labels } : {}),
  };
}
