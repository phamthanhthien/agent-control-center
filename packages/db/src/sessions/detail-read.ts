import { gatewayCalls } from '../gateway/calls.js';
import { listSessionAlerts, type SessionAlert } from './watchdog.js';
import type { AccDatabase } from '../client.js';
import { contentExpired, contentStateOf, readSessionContent } from './content.js';
import { liveStamp, tokenCounts, tokenTotal, type RulesSource, type SessionStatus, type TokenCounts } from './page-read.js';
import { getParentSession, getSession, listMcpCalls, listSessionEvents, listSessionFiles, listSubagentSessions } from './sessions.js';
import { KIND, applyCallContent, parseMeta, shellName, spreadFileDiffs, str, timelineEvent, type TimelineEvent } from './stream-rows.js';

/*
 * The Session detail page in one read: header facts, turns with their timeline rows and stored content, files and the
 * debug event list. The local server answers GET /api/v1/sessions/:id/detail with it; it is the same shaping as the
 * Next.js page (apps/web/src/lib/server/sessions.ts readSessionDetail), so both dashboards show the same values.
 */

export interface TimelineTurn {
  start: string;
  end: string | null;
  /** Turn key from the hook payload (or a counter); streamed rows find their turn with it. */
  key: string | null;
  events: TimelineEvent[];
  prompt: string | null;
  reply: string | null;
  thoughts: string[];
  /** Client only: the finished part of `reply` / `thoughts`, and the replies and thoughts the agent still writes, by event seq. */
  finalReply?: string | null;
  finalThoughts?: string[];
  live?: Record<number, { kind: 'reply' | 'thought'; text: string }>;
  /** The agent that ran the turn in a multi-agent session (`kiro`, `cursor`, `claude`...), and its model. Absent for other sessions. */
  agent?: string | null;
  model?: string | null;
}

/** `off`: the repo records metadata only. `expired`: the session is older than the 30 days content is kept. */
export interface ContentState {
  state: 'on' | 'off';
  expired: boolean;
  records: number;
}

export interface DebugEvent {
  seq: number;
  at: string;
  type: string;
  native: string;
  tool: string | null;
  /** `program` or `program sub` of a shell.exec event; null for other events. */
  program: string | null;
  path: string | null;
  ok: boolean | null;
  ms: number | null;
}

export interface SessionFile {
  path: string;
  edits: number;
  added: number | null;
  removed: number | null;
  managed: boolean;
  locked: boolean;
  lastAt: string;
}

export interface SessionDetailData {
  alerts?: SessionAlert[];
  id: string;
  tool: string;
  surface: string;
  repo: string;
  machine: string;
  branch: string | null;
  feature: string | null;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  endReason: string | null;
  model: string | null;
  mode: string | null;
  rulesVersion: string | null;
  status: SessionStatus;
  inferred: boolean;
  imported: boolean;
  title: string | null;
  rules: RulesSource;
  ruleIds: string[];
  lockedFiles: { path: string; n: number }[];
  managedFiles: { path: string; n: number }[];
  counters: { turns: number; calls: number; fail: number; files: number; mcp: number; sub: number; ctx: number | null };
  /** Token usage of this session alone; every field null when the source holds none. */
  tokens: TokenCounts;
  /** This session plus its imported sub-agent runs. Null when nothing is known. */
  tokensWithSubagents: TokenCounts | null;
  /** Set when this session is itself an imported sub-agent run. */
  subagent: string | null;
  /** The session this run belongs to; null for a top-level one, or when the parent is not stored. */
  parent: { id: string; title: string | null } | null;
  /** Imported sub-agent runs of this session. */
  subagents: { id: string; label: string; title: string | null; status: SessionStatus; turns: number; startedAt: string; tokens: number | null }[];
  turns: TimelineTurn[];
  files: SessionFile[];
  events: DebugEvent[];
  /** Kiro IDE sends no tool events: the page shows a note instead of an empty timeline. */
  fileEventsOnly: boolean;
  content: ContentState;
  /** Live stamp of the session row. */
  stamp: string;
  nowMs: number;
}

function artifactIds(json: unknown): string[] {
  if (typeof json === 'string') {
    try {
      return artifactIds(JSON.parse(json));
    } catch {
      return [];
    }
  }
  return Array.isArray(json) ? json.filter((x): x is string => typeof x === 'string') : [];
}

function sumCounts(rows: TokenCounts[]): TokenCounts {
  const add = (pick: (t: TokenCounts) => number | null): number | null => {
    const known = rows.map(pick).filter((value): value is number => value !== null);
    return known.length > 0 ? known.reduce((a, b) => a + b, 0) : null;
  };
  return {
    input: add((t) => t.input),
    output: add((t) => t.output),
    cacheRead: add((t) => t.cacheRead),
    cacheWrite: add((t) => t.cacheWrite),
    reasoning: add((t) => t.reasoning),
  };
}

/** Puts the text a turn still streams after its finished text, and keeps the finished part apart for the client. */
function showLive(turn: TimelineTurn): void {
  turn.finalReply = turn.reply;
  turn.finalThoughts = [...turn.thoughts];
  const parts = Object.entries(turn.live ?? {})
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, v]) => v);
  const replies = parts.filter((v) => v.kind === 'reply' && v.text).map((v) => v.text);
  turn.reply = [turn.reply, ...replies].filter(Boolean).join('\n\n') || null;
  turn.thoughts = [...turn.thoughts, ...parts.filter((v) => v.kind === 'thought' && v.text).map((v) => v.text)];
}

const STATUSES = ['running', 'idle', 'ended', 'error'];

/** One session with everything the detail page shows. `home` is the ACC home (stored content). Null when it does not exist. */
export async function readSessionDetailCore(db: AccDatabase, home: string, id: string, nowMs: number): Promise<SessionDetailData | null> {
  const s = await getSession(db, id);
  if (!s) return null;
  const [events, files, calls] = await Promise.all([listSessionEvents(db, s.id), listSessionFiles(db, s.id), listMcpCalls(db, { sessionId: s.id })]);
  const [children, parentRow] = await Promise.all([listSubagentSessions(db, s), getParentSession(db, s)]);

  const ruleIds = new Set<string>();
  for (const call of calls) if (call.tool === 'get_rules') for (const rid of artifactIds(call.artifactIdsJson)) ruleIds.add(rid);
  for (const e of events) if (e.type === 'rules.fetched') for (const rid of artifactIds(parseMeta(e.metaJson).artifactIds)) ruleIds.add(rid);

  const turns: TimelineTurn[] = [];
  const byKey = new Map<string, TimelineTurn>();
  let anon = 0;
  const lastKey = { v: '' };
  const debug: DebugEvent[] = events.map((e) => ({
    seq: e.seq,
    at: e.ts,
    type: e.type,
    native: e.native,
    tool: e.tool,
    program: e.type === 'shell.exec' ? shellName(parseMeta(e.metaJson)) : null,
    path: e.path,
    ok: e.ok,
    ms: e.durationMs,
  }));
  const stored = readSessionContent(db, home, s.id);
  const alerts = listSessionAlerts(db, { open: true, sessionId: id });
  const evidence = new Set(alerts.flatMap((a) => (Array.isArray(a.evidence.eventIds) ? a.evidence.eventIds : [])));
  const tlById = new Map<string, TimelineEvent>();
  const turnById = new Map<string, TimelineTurn>();
  const blank = (at: string): TimelineTurn => ({ start: at, end: null, key: null, events: [], prompt: null, reply: null, thoughts: [] });
  for (const e of events) {
    const meta = parseMeta(e.metaJson);
    if (e.type === 'turn.start') {
      // A prompt always opens a turn, even when the previous one never got a stop event.
      let key = str(meta.turn);
      if (!key) {
        anon += 1;
        key = `t${anon}`;
      }
      lastKey.v = key;
      let turn = byKey.get(key);
      if (!turn) {
        turn = blank(e.ts);
        byKey.set(key, turn);
        turn.key = key;
        turns.push(turn);
      }
      turnById.set(e.id, turn);
      const who = e.agentId ?? str(meta.agent);
      if (who) turn.agent = who;
      const model = str(meta.model);
      if (model) turn.model = model;
    } else if (e.type === 'agent.reply' || e.type === 'agent.thought') {
      const turnKey = str(meta.turn);
      const turn = (turnKey ? byKey.get(turnKey) : undefined) ?? turns[turns.length - 1];
      if (turn) turnById.set(e.id, turn);
      // A reply the agent still writes: its text so far, kept apart by seq so the live stream can replace it.
      if (turn && meta.streaming === true)
        turn.live = { ...turn.live, [e.seq]: { kind: e.type === 'agent.reply' ? 'reply' : 'thought', text: str(meta.partial) ?? '' } };
    } else if (KIND[e.type]) {
      const key = str(meta.turn) ?? (lastKey.v || `t${anon}`);
      lastKey.v = key;
      let turn = byKey.get(key);
      if (!turn) {
        turn = blank(e.ts);
        byKey.set(key, turn);
        turn.key = key;
        turns.push(turn);
      }
      const row = timelineEvent(e, meta);
      if (evidence.has(e.id)) row.highlighted = true;
      turn.events.push(row);
      tlById.set(e.id, row);
      turnById.set(e.id, turn);
      turn.end = e.ts;
    } else if (e.type === 'turn.stop' || e.type === 'turn.error') {
      const key = str(meta.turn);
      if (!key) {
        anon += 1;
        lastKey.v = '';
      }
      const turn = (key ? byKey.get(key) : turns[turns.length - 1]) ?? null;
      if (turn) {
        turn.end = e.ts;
        turnById.set(e.id, turn);
      }
    }
  }

  // Negative ids keep audit rows out of the hook stream's positive sequence cursor.
  let auditSeq = 0;
  let turnIndex = 0;
  const audited = new Set<TimelineTurn>();
  for (const call of gatewayCalls(db, { sessionId: s.id })) {
    if (!turns.length) turns.push(blank(call.ts));
    while (turnIndex + 1 < turns.length && turns[turnIndex + 1]!.start <= call.ts) turnIndex++;
    const turn = turns[turnIndex]!;
    audited.add(turn);
    turn.events.push({
      seq: --auditSeq,
      kind: 'mcp',
      at: call.ts,
      name: 'call_tool ' + call.serverId + '/' + call.tool,
      detail: [call.access, call.decision, call.decidedBy].join(' / '),
      ok: !call.isError,
      running: false,
      ms: call.durationMs,
      path: null,
      op: null,
      added: null,
      removed: null,
      locked: false,
      managed: false,
      calls: null,
      files: null,
      pct: null,
      useId: null,
      turn: turn.key,
      content: null,
    });
  }
  for (const turn of audited) turn.events.sort((a, b) => a.at.localeCompare(b.at));

  // Session content: prompts and replies go to the turn, tool input/output and diffs to the call that made them.
  for (const record of stored) {
    const turn = record.eid ? turnById.get(record.eid) : undefined;
    if (!turn) continue;
    if (record.kind === 'prompt' && record.text) turn.prompt = turn.prompt ? `${turn.prompt}\n\n${record.text}` : record.text;
    else if (record.kind === 'reply' && record.text) turn.reply = turn.reply ? `${turn.reply}\n\n${record.text}` : record.text;
    else if (record.kind === 'thought' && record.text) turn.thoughts.push(record.text);
    else {
      const tl = record.eid ? tlById.get(record.eid) : undefined;
      if (!tl) continue;
      applyCallContent(tl, record);
    }
  }
  for (const turn of turns) spreadFileDiffs(turn.events);
  for (const turn of turns) if (turn.live) showLive(turn);

  // Locked and managed flags come from the derived policy events and the per-file table.
  const lockedSet = new Set(files.filter((f) => f.locked).map((f) => f.path));
  const managedSet = new Set(files.filter((f) => f.managed).map((f) => f.path));
  for (const turn of turns)
    for (const ev of turn.events)
      if (ev.kind === 'file' && ev.path) Object.assign(ev, { locked: lockedSet.has(ev.path), managed: managedSet.has(ev.path) && !lockedSet.has(ev.path) });
  // A turn still open at the end of a running session has no end time.
  const lastTurn = turns[turns.length - 1];
  const status = (STATUSES.includes(s.status) ? s.status : 'ended') as SessionStatus;
  if (status === 'ended' || status === 'error') for (const turn of turns) for (const ev of turn.events) ev.running = false;
  if (status === 'running' && lastTurn) {
    lastTurn.end = null;
    const lastEv = lastTurn.events[lastTurn.events.length - 1];
    if (lastEv && lastEv.kind === 'tool' && lastEv.ok === null) lastEv.running = true;
  }

  const fileRows: SessionFile[] = files
    .map((f) => ({ path: f.path, edits: f.edits, added: f.added, removed: f.removed, managed: f.managed, locked: f.locked, lastAt: f.lastAt }))
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  const end = new Date(s.endedAt ?? s.lastEventAt).getTime();
  return {
    id: s.id,
    tool: s.targetId,
    surface: s.surface,
    repo: s.workspaceId,
    machine: s.machineId,
    branch: s.gitBranch,
    feature: s.specFeature,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    durationMs: Math.max(0, end - new Date(s.startedAt).getTime()),
    endReason: s.endReason,
    model: s.model,
    mode: s.mode,
    rulesVersion: s.rulesVersion,
    status,
    inferred: s.inferred,
    imported: s.source === 'import',
    title: s.title,
    rules: (['mcp', 'mcp_est', 'files', 'none'].includes(s.rulesSource) ? s.rulesSource : 'none') as RulesSource,
    ruleIds: [...ruleIds],
    lockedFiles: files.filter((f) => f.locked).map((f) => ({ path: f.path, n: f.edits })),
    managedFiles: files.filter((f) => f.managed && !f.locked).map((f) => ({ path: f.path, n: f.edits })),
    counters: { turns: s.turns, calls: s.toolCalls, fail: s.toolFailures, files: s.fileEdits, mcp: s.mcpCalls, sub: s.subagents, ctx: s.contextPeakPct },
    tokens: tokenCounts(s),
    tokensWithSubagents: children.length > 0 ? sumCounts([tokenCounts(s), ...children.map(tokenCounts)]) : null,
    subagent: s.subagentLabel,
    parent: parentRow ? { id: parentRow.id, title: parentRow.title } : null,
    subagents: children.map((c) => ({
      id: c.id,
      label: c.subagentLabel ?? 'sub-agent',
      title: c.title,
      status: (STATUSES.includes(c.status) ? c.status : 'ended') as SessionStatus,
      turns: c.turns,
      startedAt: c.startedAt,
      tokens: tokenTotal(tokenCounts(c)),
    })),
    turns,
    files: fileRows,
    events: debug,
    content: { state: contentStateOf(db, s.workspaceId), expired: contentExpired(s.lastEventAt, nowMs), records: stored.length },
    fileEventsOnly: s.targetId === 'kiro' && s.surface === 'ide' && s.toolCalls === 0 && s.fileEdits > 0,
    alerts,
    stamp: liveStamp([s], alerts),
    nowMs,
  };
}
