import type { StreamRow, TimelineEvent } from '@acc/server-client/browser';

/*
 * The chat thread of an Agents-page session, folded from the timeline rows the ACP stream pushes. The stream sends the whole
 * history first, then each new row, and a row again (same seq) while a reply grows. The page keeps the latest version of each
 * seq and folds them here with the rules apps/web uses (features/sessions/lib/timeline.ts `applyStream`). Pure, for tests.
 */

export interface ThreadTurn {
  /** Turn key from the hook payload, or null. */
  key: string | null;
  start: string;
  /** When the turn stopped; null while it runs. */
  end: string | null;
  /** True when the turn ended with an error. */
  failed: boolean;
  agent: string | null;
  model: string | null;
  prompt: string | null;
  /** The answer so far: finished parts and the part the agent still writes, in order. */
  reply: string | null;
  thoughts: string[];
  /** True while a reply or thought of this turn still grows. */
  streaming: boolean;
  events: TimelineEvent[];
}

/** The latest version of each row, by seq. A row that comes again replaces the one before. */
export function mergeRows(known: ReadonlyMap<number, StreamRow>, rows: readonly StreamRow[]): Map<number, StreamRow> {
  const next = new Map(known);
  for (const row of rows) next.set(row.seq, row);
  return next;
}

const join = (parts: string[]): string | null => parts.filter(Boolean).join('\n\n') || null;

export function foldThread(rows: Iterable<StreamRow>): ThreadTurn[] {
  const sorted = [...rows].sort((a, b) => a.seq - b.seq);
  const turns: (ThreadTurn & { replies: string[] })[] = [];
  const open = (at: string, key: string | null) => {
    turns.push({
      key,
      start: at,
      end: null,
      failed: false,
      agent: null,
      model: null,
      prompt: null,
      reply: null,
      thoughts: [],
      streaming: false,
      events: [],
      replies: [],
    });
    return turns[turns.length - 1]!;
  };
  // A known key finds its turn. An unknown key opens a new turn for a row, and falls back to the last turn for a reply.
  const find = (key: string | null, orLast: boolean) => {
    if (key) for (let i = turns.length - 1; i >= 0; i--) if (turns[i]!.key === key) return turns[i]!;
    return key && !orLast ? undefined : turns[turns.length - 1];
  };
  for (const r of sorted) {
    if (r.row) {
      const turn = find(r.row.turn, false) ?? open(r.row.at, r.row.turn);
      turn.events.push(r.row);
      continue;
    }
    const t = r.turn;
    if (!t) continue;
    if (t.type === 'turn.start') {
      const turn = (t.key ? turns.find((x) => x.key === t.key) : undefined) ?? open(t.at, t.key);
      if (t.agent) turn.agent = t.agent;
      if (t.model) turn.model = t.model;
      if (t.text) turn.prompt = turn.prompt ? `${turn.prompt}\n\n${t.text}` : t.text;
      continue;
    }
    const turn = find(t.key, true);
    if (!turn) continue;
    if (t.type === 'turn.stop' || t.type === 'turn.error') {
      turn.end = t.at;
      turn.failed = t.type === 'turn.error';
    } else {
      if (t.running) turn.streaming = true;
      if (!t.text) continue;
      if (t.type === 'agent.reply') turn.replies.push(t.text);
      else turn.thoughts.push(t.text);
    }
  }
  return turns.map(({ replies, ...turn }) => ({ ...turn, reply: join(replies), streaming: turn.streaming && turn.end === null }));
}

/** Total rows of a thread, for the "n new" count of the jump button. */
export const threadSize = (turns: readonly ThreadTurn[]): number => turns.reduce((n, t) => n + t.events.length + (t.reply ? 1 : 0), 0);

export type TextPart = { kind: 'text'; text: string } | { kind: 'code'; lang: string; text: string };

/**
 * Agent text split on fenced code blocks (```lang ... ```), so code keeps its layout in a scrolling box and the rest wraps.
 * An unclosed fence (the agent still writes it) runs to the end of the text.
 */
export function splitFences(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const lines = text.split('\n');
  let buffer: string[] = [];
  let code: { lang: string; lines: string[] } | null = null;
  const flush = () => {
    const joined = buffer.join('\n');
    if (joined.trim()) parts.push({ kind: 'text', text: joined.replace(/^\n+|\n+$/g, '') });
    buffer = [];
  };
  for (const line of lines) {
    const fence = /^\s*```\s*([\w+#.-]*)\s*$/.exec(line);
    if (code) {
      if (fence && !fence[1]) {
        parts.push({ kind: 'code', lang: code.lang, text: code.lines.join('\n') });
        code = null;
      } else code.lines.push(line);
    } else if (fence) {
      flush();
      code = { lang: fence[1] ?? '', lines: [] };
    } else buffer.push(line);
  }
  if (code) parts.push({ kind: 'code', lang: code.lang, text: code.lines.join('\n') });
  else flush();
  return parts;
}

/** Shell rows within this window of their tool call belong to it when neither side has a tool use id. */
const SAME_CALL_MS = 2000;

/** One step of a turn: a tool call or file edit, with the shell rows of the same call folded in. */
export interface ThreadStep {
  e: TimelineEvent;
  shells: TimelineEvent[];
  command: string | null;
}

/** One row per tool call, as apps/web groups the timeline (`groupSteps`). */
export function groupSteps(events: readonly TimelineEvent[]): ThreadStep[] {
  const steps: ThreadStep[] = [];
  const byUse = new Map<string, ThreadStep>();
  const belongs = (parent: TimelineEvent, shell: TimelineEvent) => {
    if (parent.kind !== 'tool') return false;
    if (shell.useId || parent.useId) return shell.useId === parent.useId;
    return Math.abs(Date.parse(shell.at) - Date.parse(parent.at)) <= SAME_CALL_MS;
  };
  for (const e of events) {
    const prev = steps[steps.length - 1];
    const owner = e.kind === 'shell' ? ((e.useId ? byUse.get(e.useId) : undefined) ?? (prev && belongs(prev.e, e) ? prev : undefined)) : undefined;
    if (owner) {
      owner.shells.push(e);
      continue;
    }
    const step: ThreadStep = { e, shells: [], command: null };
    steps.push(step);
    if (e.kind === 'tool' && e.useId) byUse.set(e.useId, step);
  }
  for (const step of steps) step.command = step.e.content?.command ?? step.shells.find((s) => s.content?.command)?.content?.command ?? null;
  return steps;
}

export function stepStatus(step: ThreadStep): 'running' | 'failed' | 'ok' | 'unknown' {
  if (step.e.running) return 'running';
  if (step.e.ok === false || step.shells.some((s) => s.ok === false)) return 'failed';
  if (step.e.ok === true || step.e.ms !== null) return 'ok';
  return 'unknown';
}
