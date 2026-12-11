import type { SessionFile, StreamRow, TimelineEvent, TimelineTurn } from '@/lib/server/sessions';

/* Client-side timeline model. The page renders the turns once on the server; rows that arrive over SSE are folded into
 * them here, with the same rules `readSessionDetail` uses, so the page never has to be re-rendered to show a new event. */

/** Highest event seq the server render already contains. Streamed rows at or below it are dropped. */
export function maxSeq(turns: TimelineTurn[]): number {
  return turns.reduce((m, t) => t.events.reduce((n, e) => Math.max(n, e.seq), m), 0);
}

/**
 * Folds streamed rows into the turns of the page. Pure: turns that no row touches keep their object identity, so memoised
 * rows do not render again. Rows are expected in seq order; duplicates and rows the page already has are skipped.
 */
export function applyStream(turns: TimelineTurn[], rows: StreamRow[], known = maxSeq(turns), updates: StreamRow[] = []): TimelineTurn[] {
  const fresh = rows.filter((r) => r.seq > known);
  if (fresh.length === 0 && updates.length === 0) return turns;
  const out = [...turns];
  const copied = new Set<number>();
  const edit = (i: number): TimelineTurn => {
    if (!copied.has(i)) {
      const old = out[i]!;
      // `finalReply` and `finalThoughts` hold the finished text; `reply` and `thoughts` also hold what is still streaming.
      out[i] = {
        ...old,
        events: [...old.events],
        thoughts: [...old.thoughts],
        finalReply: old.finalReply !== undefined ? old.finalReply : old.reply,
        finalThoughts: old.finalThoughts ?? old.thoughts,
      };
      if (old.live) out[i]!.live = { ...old.live };
      copied.add(i);
    }
    return out[i]!;
  };
  // A known key finds its turn; an unknown key is a new turn for rows and falls back to the last turn for replies.
  const find = (key: string | null, orLast: boolean): number => {
    if (key) for (let i = out.length - 1; i >= 0; i--) if (out[i]!.key === key) return i;
    return key && !orLast ? -1 : out.length - 1;
  };
  const open = (at: string, key: string | null): number => {
    out.push({ start: at, end: null, key, events: [], prompt: null, reply: null, thoughts: [] });
    copied.add(out.length - 1);
    return out.length - 1;
  };
  let last = known;
  for (const r of fresh) {
    if (r.seq <= last) continue;
    last = r.seq;
    if (r.row) {
      let i = find(r.row.turn, false);
      if (i < 0) i = open(r.row.at, r.row.turn);
      const turn = edit(i);
      turn.events.push(r.row);
      turn.end = null;
    } else if (r.turn) {
      const t = r.turn;
      if (t.type === 'turn.start') {
        const existing = t.key ? out.findIndex((x) => x.key === t.key) : -1;
        const i = existing >= 0 ? existing : open(t.at, t.key);
        if (t.agent || t.model) {
          const turn = edit(i);
          if (t.agent) turn.agent = t.agent;
          if (t.model) turn.model = t.model;
        }
        if (t.text) {
          const turn = edit(i);
          turn.prompt = turn.prompt ? `${turn.prompt}\n\n${t.text}` : t.text;
        }
      } else {
        const i = find(t.key, true);
        if (i < 0) continue;
        const turn = edit(i);
        if (t.type === 'turn.stop' || t.type === 'turn.error') turn.end = t.at;
        else part(turn, r.seq, t);
      }
    }
  }
  // Rows that changed in place replace the row with the same seq (a running call that ended), or the text of a reply that grew.
  for (const u of updates) {
    if (u.turn && (u.turn.type === 'agent.reply' || u.turn.type === 'agent.thought')) {
      const i = out.findIndex((x) => x.live?.[u.seq]);
      if (i >= 0) part(edit(i), u.seq, u.turn);
      else if (u.turn.running) {
        // The page was rendered again after the reply started (a refresh): attach the growing text to its turn. A finished reply
        // the page does not know as running is already in the render, or comes with the next one, so it is not added twice.
        const at = find(u.turn.key, true);
        if (at >= 0) part(edit(at), u.seq, u.turn);
      }
      continue;
    }
    if (!u.row) continue;
    for (let i = 0; i < out.length; i++) {
      const at = out[i]!.events.findIndex((e) => e.seq === u.seq);
      if (at < 0) continue;
      const turn = edit(i);
      turn.events[at] = u.row;
      break;
    }
  }
  for (const i of copied) show(out[i]!);
  return out;
}

/** One reply or thought of a turn. A running one is kept apart by its seq until it ends, so each update replaces its text. */
function part(turn: TimelineTurn, seq: number, t: NonNullable<StreamRow['turn']>): void {
  const kind = t.type === 'agent.reply' ? 'reply' : 'thought';
  if (t.running) {
    turn.live = { ...turn.live, [seq]: { kind, text: t.text ?? '' } };
    return;
  }
  if (turn.live?.[seq]) {
    const rest = { ...turn.live };
    delete rest[seq];
    turn.live = rest;
  }
  if (!t.text) return;
  if (kind === 'reply') turn.finalReply = turn.finalReply ? `${turn.finalReply}\n\n${t.text}` : t.text;
  else turn.finalThoughts = [...(turn.finalThoughts ?? []), t.text];
}

/** `reply` and `thoughts` show the finished text and, after it, whatever the agent has written so far. */
function show(turn: TimelineTurn): void {
  const live = Object.entries(turn.live ?? {})
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, v]) => v);
  const replies = live.filter((v) => v.kind === 'reply' && v.text).map((v) => v.text);
  const thoughts = live.filter((v) => v.kind === 'thought' && v.text).map((v) => v.text);
  turn.reply = [turn.finalReply, ...replies].filter(Boolean).join('\n\n') || null;
  turn.thoughts = [...(turn.finalThoughts ?? []), ...thoughts];
}

/** Shell words that old chained-command rows recorded as programs. They say nothing about what ran. */
const NOISE = new Set(['do', 'done', 'for', 'while', 'until', 'then', 'fi', 'if', 'else', 'elif', 'esac', 'case', 'in', 'true', 'false', 'cd']);
/** Shell rows within this window of their tool call belong to it when neither side has a tool use id. */
const SAME_CALL_MS = 2000;

/** One timeline step: a tool call or file edit, with the shell rows that belong to it folded in. */
export interface Step {
  e: TimelineEvent;
  /** Shell rows of this call (old data stored one per program of a chain). Empty for other steps. */
  shells: TimelineEvent[];
  /** Distinct programs of the call, in order, without shell keywords: `sed`, `grep`, `head`. */
  programs: string[];
  /** The command to show: from the call, else from the first shell row. */
  command: string | null;
}

const belongs = (parent: TimelineEvent, shell: TimelineEvent): boolean => {
  if (parent.kind !== 'tool') return false;
  if (shell.useId || parent.useId) return shell.useId === parent.useId;
  return Math.abs(Date.parse(shell.at) - Date.parse(parent.at)) <= SAME_CALL_MS;
};

/**
 * One row per tool call. `shell.exec` rows that follow a `tool.call` of the same call (same tool use id, or the same
 * moment when the tool sends none) are nested under it. Handles rows stored before 35463d7, which wrote one shell row per
 * program of a chain, and newer rows with a single shell row per call.
 */
export function groupSteps(events: TimelineEvent[]): Step[] {
  const steps: Step[] = [];
  const byUse = new Map<string, Step>();
  for (const e of events) {
    const prev = steps[steps.length - 1];
    const owner = e.kind === 'shell' ? ((e.useId ? byUse.get(e.useId) : undefined) ?? (prev && belongs(prev.e, e) ? prev : undefined)) : undefined;
    if (owner) {
      owner.shells.push(e);
      continue;
    }
    const step: Step = { e, shells: [], programs: [], command: null };
    steps.push(step);
    if (e.kind === 'tool' && e.useId) byUse.set(e.useId, step);
  }
  for (const step of steps) {
    const names = step.shells.map((s) => s.name);
    const kept = names.filter((n) => !NOISE.has(n.split(' ')[0]!));
    const list = kept.length > 0 ? kept : names;
    step.programs = [...new Set(list)];
    step.command = step.e.content?.command ?? step.shells.find((s) => s.content?.command)?.content?.command ?? null;
  }
  return steps;
}

/** Last row of a step decides whether it is still running; failed if any part failed. */
export function stepStatus(step: Step): 'running' | 'failed' | 'ok' | 'unknown' {
  if (step.e.running) return 'running';
  if (step.e.ok === false) return 'failed';
  if (step.e.ok === true || step.e.ms !== null) return 'ok';
  return 'unknown';
}

/**
 * The Files touched table is rendered once on the server. File edits that arrive over the stream after that render (rows
 * with a seq above `known`) are folded into it here, so the table grows with the timeline. Pure: `files` is not changed.
 */
export function mergeFiles(files: SessionFile[], turns: TimelineTurn[], known: number): SessionFile[] {
  const byPath = new Map(files.map((f) => [f.path, f]));
  let changed = false;
  for (const turn of turns) {
    for (const e of turn.events) {
      if (e.kind !== 'file' || !e.path || e.seq <= known) continue;
      changed = true;
      const prev = byPath.get(e.path);
      const sum = (a: number | null | undefined, b: number | null): number | null => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));
      byPath.set(e.path, {
        path: e.path,
        edits: (prev?.edits ?? 0) + 1,
        added: sum(prev?.added, e.added),
        removed: sum(prev?.removed, e.removed),
        managed: prev?.managed ?? e.managed,
        locked: prev?.locked ?? e.locked,
        lastAt: prev && prev.lastAt > e.at ? prev.lastAt : e.at,
      });
    }
  }
  if (!changed) return files;
  return [...byPath.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}
