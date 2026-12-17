'use client';

import { createContext, memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@acc/ui/components/collapsible';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
  type TraceStatus,
} from '@acc/ui/components/trace';
import { Dialog, DialogContent, DialogTitle } from '@acc/ui/components/dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@acc/ui/components/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@acc/ui/components/tooltip';
import { Icon, type IconName } from '@/components/common/icon';
import { StatusBadge } from '@/components/common/status-badge';
import { AgentBadge } from '@/components/common/agent-badge';
import { Tip } from '@/components/common/tip';
import { badgeVariants } from '@acc/ui/components/badge';
import { cn } from '@acc/ui/lib/utils';
import { usePrefs } from '@/lib/prefs';
import { groupSteps, stepStatus, type Step } from '@/features/sessions/lib/timeline';
import type { TimelineKind, TimelineTurn } from '@/lib/server/sessions';
import { CallContent, TurnReply, TurnTexts, TurnThoughts } from './session-content';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Message, MessageContent, MessageHeader } from '@/components/ui/message';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from '@/components/ui/message-scroller';
import { Clock, fmtDur, useS } from '@/components/common/sessions-common';

/** Pixels from the bottom that still count as "at the bottom". */
const BOTTOM_SLACK = 16;

const ICON: Record<TimelineKind, IconName> = { tool: 'wrench', mcp: 'plug', file: 'pencil', shell: 'term', sub: 'bot', compact: 'layers' };

/* ----------------------------------------------------------------- ui state */

/**
 * What the reader opened. It lives above the inline panel and the drawer, so both show the same turns and rows open, and
 * it is keyed by turn and event identity, so rows that arrive over the stream never reset it.
 */
interface Ui {
  turnOpen: (id: string, index: number, count: number) => boolean;
  toggleTurn: (id: string, index: number, count: number) => void;
  pinTurn: (id: string) => void;
  stepOpen: (seq: number) => boolean;
  toggleStep: (seq: number, turnId: string) => void;
  /** True while a search is active: every matching turn is shown open. */
  forced: boolean;
}

const UiContext = createContext<Ui | null>(null);

function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error('Timeline rows render inside a TimelineViewer');
  return ui;
}

function useUiState(forced: boolean): Ui {
  const [turns, setTurns] = useState<Record<string, boolean>>({});
  const [steps, setSteps] = useState<Record<number, boolean>>({});
  // A turn is open when it first appears if it is one of the last two (or the session is short). It keeps that state
  // afterwards, so a new turn never closes the one the reader is looking at.
  const initial = useRef(new Map<string, boolean>());
  const base = (id: string, index: number, count: number) => {
    let v = initial.current.get(id);
    if (v === undefined) {
      v = count < 3 || index >= count - 2;
      initial.current.set(id, v);
    }
    return v;
  };
  return useMemo<Ui>(
    () => ({
      forced,
      turnOpen: (id, index, count) => forced || (turns[id] ?? base(id, index, count)),
      toggleTurn: (id, index, count) => setTurns((t) => ({ ...t, [id]: !(t[id] ?? base(id, index, count)) })),
      pinTurn: (id) => setTurns((t) => (t[id] === true ? t : { ...t, [id]: true })),
      stepOpen: (seq) => steps[seq] === true,
      toggleStep: (seq, turnId) => {
        setSteps((m) => ({ ...m, [seq]: !m[seq] }));
        setTurns((t) => (t[turnId] === true ? t : { ...t, [turnId]: true }));
      },
    }),
    [forced, turns, steps]
  );
}

/* --------------------------------------------------------------------- rows */

function ms(v: number): string {
  return v < 1000 ? `${Math.round(v)}ms` : v < 10_000 ? `${(v / 1000).toFixed(1)}s` : fmtDur(v);
}

function StatusDot({ step }: { step: Step }) {
  const s = useS();
  const st = stepStatus(step);
  const label = st === 'running' ? s('d.running') : st === 'failed' ? s('d.failed') : st === 'ok' ? s('d.ok') : s('d.unknown');
  const cls = st === 'running' ? 'pulse bg-running' : st === 'failed' ? 'bg-error' : st === 'ok' ? 'bg-synced' : 'border border-muted-foreground/50';
  return <span role="img" aria-label={label} title={label} className={`inline-block size-2 shrink-0 rounded-full ${cls}`} />;
}

/** The part of a row that says what happened: program list, file, tool or subagent, as a Trace title and description. */
function StepLabel({ step }: { step: Step }) {
  const s = useS();
  const e = step.e;
  if (e.kind === 'file')
    return (
      <>
        <TraceTitle className="mono">{e.path}</TraceTitle>
        {e.op ? <TraceDescription>{s(`d.op.${e.op}`)}</TraceDescription> : null}
        {e.locked ? (
          <StatusBadge kind="error" tip="locked_edit" className="shrink-0">
            <Icon n="lock" />
            {s('d.fl.locked')}
          </StatusBadge>
        ) : null}
        {e.managed ? (
          <Tip k="managed_edit" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'shrink-0')}>
            {s('d.fl.managed')}
          </Tip>
        ) : null}
      </>
    );
  if (e.kind === 'sub')
    return (
      <>
        <TraceTitle className="mono">{e.name}</TraceTitle>
        {e.calls !== null || e.files !== null ? <TraceDescription>{s('d.sub.d', { c: e.calls ?? 0, f: e.files ?? 0 })}</TraceDescription> : null}
      </>
    );
  if (e.kind === 'compact')
    return (
      <>
        <TraceTitle>{s('d.l.compact')}</TraceTitle>
        {e.pct !== null ? <TraceDescription>{s('d.compact.d', { p: e.pct })}</TraceDescription> : null}
      </>
    );
  if (step.programs.length > 0)
    return (
      <>
        <TraceTitle className="mono">{step.programs.join(' · ')}</TraceTitle>
        <TraceDescription>{e.name}</TraceDescription>
      </>
    );
  return (
    <>
      <TraceTitle className="mono">{e.name}</TraceTitle>
      {/* A long detail (an MCP query, a path) shrinks and truncates instead of pushing the title off the row. */}
      {e.detail && e.detail !== e.name ? <TraceDescription className="min-w-0 shrink truncate">{e.detail}</TraceDescription> : null}
    </>
  );
}

function traceStatus(step: Step): TraceStatus | undefined {
  const st = stepStatus(step);
  return st === 'running' ? 'running' : st === 'failed' ? 'error' : undefined;
}

/** Diff stat, duration, time and status, right-aligned so they line up across rows. */
function StepMeta({ step }: { step: Step }) {
  const e = step.e;
  const secs = e.kind === 'sub' || e.kind === 'compact' ? null : e.ms;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
      {e.kind === 'file' && (e.added !== null || e.removed !== null) ? (
        <span className="mono text-xs whitespace-nowrap">
          <span className="text-diff-add">+{e.added ?? 0}</span> <span className="text-diff-del">−{e.removed ?? 0}</span>
        </span>
      ) : null}
      {secs !== null ? <span className="mono hidden text-xs text-muted-foreground sm:inline">{ms(secs)}</span> : null}
      <span className="mono w-[4.5rem] text-right text-xs text-muted-foreground">
        <Clock iso={e.at} seconds />
      </span>
      <StatusDot step={step} />
    </span>
  );
}

const StepRow = memo(function StepRow({ step, turnId }: { step: Step; turnId: string }) {
  const s = useS();
  const ui = useUi();
  const e = step.e;
  const detailed = step.e.content
    ? { ...step.e, content: { ...step.e.content, command: step.command ?? step.e.content.command } }
    : step.command
      ? { ...step.e, content: { input: null, output: null, command: step.command, files: [] } }
      : step.e;
  const expandable = !!detailed.content || step.programs.length > 0;
  // The Commit pattern from Trace: a file edit opens its diff in a sheet, so a long diff never stretches the turn.
  const diffSheet = e.kind === 'file' && (detailed.content?.files.length ?? 0) > 0;
  const line = (
    <TraceLine status={traceStatus(step)} className="text-[13px]">
      <TraceIcon title={s(`d.l.${e.kind}`)}>
        <Icon n={ICON[e.kind]} />
      </TraceIcon>
      <StepLabel step={step} />
    </TraceLine>
  );
  if (diffSheet) return <FileStepRow step={step} line={line} detailed={detailed} />;
  if (!expandable)
    return (
      <div className="flex min-h-7 items-center rounded-md px-2 py-1">
        {line}
        <StepMeta step={step} />
      </div>
    );
  return (
    <TraceCollapsible open={ui.stepOpen(e.seq)} onOpenChange={() => ui.toggleStep(e.seq, turnId)} className="rounded-md px-2 py-1 hover:bg-muted/40">
      <div className="flex min-h-5 items-center">
        <TraceCollapsibleTrigger title={s('tl.expand')}>{line}</TraceCollapsibleTrigger>
        <StepMeta step={step} />
      </div>
      <TraceCollapsibleContent>
        <CallContent e={detailed} programs={step.command ? [] : step.programs} className="pb-1" />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
});

/** A file edit row: the line opens a right-side sheet with the diff. The Sheet stays mounted so it slides in and out. */
function FileStepRow({ step, line, detailed }: { step: Step; line: React.ReactNode; detailed: Step['e'] }) {
  const s = useS();
  const [open, setOpen] = useState(false);
  const e = step.e;
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <div className="flex min-h-7 items-center rounded-md px-2 py-1 hover:bg-muted/40">
        <SheetTrigger
          title={s('tl.diff.open')}
          className="group/trace-collapsible-trigger flex w-fit max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md text-left text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {line}
          <TraceIcon>
            <Icon n="ext" className="size-3.5" />
          </TraceIcon>
        </SheetTrigger>
        <StepMeta step={step} />
      </div>
      <SheetContent side="right" className="gap-0 p-0 data-[side=right]:w-[min(80vw,960px)] data-[side=right]:sm:max-w-none">
        <SheetHeader className="border-b pr-12">
          <SheetTitle className="mono truncate text-[14px]">{e.path}</SheetTitle>
          <SheetDescription className="flex items-center gap-2 text-xs">
            {e.op ? <span>{s(`d.op.${e.op}`)}</span> : null}
            {e.added !== null || e.removed !== null ? (
              <span className="mono">
                <span className="text-diff-add">+{e.added ?? 0}</span> <span className="text-diff-del">−{e.removed ?? 0}</span>
              </span>
            ) : null}
            <span className="mono">
              <Clock iso={e.at} seconds />
            </span>
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 scrollbar-thin overflow-y-auto p-4">
          <CallContent e={detailed} programs={step.command ? [] : step.programs} tall />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** One line of the prompt, for the turn header. Hidden while names are redacted. */
function promptPreview(text: string | null): string {
  if (!text) return '';
  const line = text.split('\n').find((l) => l.trim()) ?? '';
  return line.trim();
}

const TurnSection = memo(function TurnSection({
  turn,
  events,
  index,
  count,
}: {
  turn: TimelineTurn;
  events: TimelineTurn['events'];
  index: number;
  count: number;
}) {
  const s = useS();
  const ui = useUi();
  const [{ redact }] = usePrefs();
  const id = turn.key ?? turn.start;
  const open = ui.turnOpen(id, index, count);
  const steps = useMemo(() => groupSteps(events), [events]);
  const dur = turn.end ? Math.max(0, Date.parse(turn.end) - Date.parse(turn.start)) : null;
  const preview = redact ? '' : promptPreview(turn.prompt);
  const live = turn.end === null;
  return (
    <Collapsible
      render={<section />}
      open={open}
      onOpenChange={() => ui.toggleTurn(id, index, count)}
      className="overflow-hidden rounded-lg border"
      aria-label={s('d.turn', { n: index + 1 })}
    >
      <CollapsibleTrigger className="group/turn flex w-full items-center gap-2.5 bg-muted/40 px-3 py-2 text-left hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <Icon n="chev" className="size-4 shrink-0 transition-transform group-aria-expanded/turn:rotate-90" />
        <b className="shrink-0 text-[13px]">{s('d.turn', { n: index + 1 })}</b>
        <span className="mono shrink-0 text-xs text-muted-foreground">
          <Clock iso={turn.start} seconds />
        </span>
        <span className="mono shrink-0 text-xs text-muted-foreground">{dur !== null ? ms(dur) : live ? '…' : ''}</span>
        {turn.agent ? <AgentBadge agent={turn.agent} model={turn.model} /> : null}
        <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
          {preview || (redact || !turn.prompt ? <i>{s('tl.noprompt')}</i> : null)}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">{steps.length === 1 ? s('tl.step1') : s('tl.steps', { n: steps.length })}</span>
      </CollapsibleTrigger>
      {/* The animate-ui panel animates height and opacity and unmounts when closed, so long sessions stay light. */}
      <CollapsibleContent>
        <div className="border-t">
          {turn.prompt || turn.thoughts.length ? (
            <div className="border-b p-3">
              <TurnTexts turn={turn} />
            </div>
          ) : null}
          {steps.length > 0 ? (
            <Trace className="gap-0.5 p-1.5">
              {steps.map((st) => (
                <StepRow key={st.e.seq} step={st} turnId={id} />
              ))}
            </Trace>
          ) : (
            <p className="px-3 py-2 text-xs text-muted-foreground">{s('tl.empty')}</p>
          )}
          {turn.reply ? (
            <div className="border-t p-3">
              <TurnReply turn={turn} />
            </div>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
});

export interface ShownTurn {
  t: TimelineTurn;
  i: number;
  events: TimelineTurn['events'];
}

function TurnList({ turns, count }: { turns: ShownTurn[]; count: number }) {
  return (
    <div className="space-y-2">
      {turns.map(({ t, i, events }) => (
        <TurnSection key={t.key ?? t.start} turn={t} events={events} index={i} count={count} />
      ))}
    </div>
  );
}

/* --------------------------------------------------------------------- chat */

/**
 * One turn as two chat messages: the prompt in a user bubble (the scroll anchor), then the agent's turn at full width with its
 * reasoning, the steps it took (folded like the turn list) and the Markdown answer.
 */
const ChatTurn = memo(function ChatTurn({ turn, events, index, count }: { turn: TimelineTurn; events: TimelineTurn['events']; index: number; count: number }) {
  const s = useS();
  const ui = useUi();
  const [{ redact }] = usePrefs();
  const id = turn.key ?? turn.start;
  const open = ui.turnOpen(id, index, count);
  const steps = useMemo(() => groupSteps(events), [events]);
  const dur = turn.end ? Math.max(0, Date.parse(turn.end) - Date.parse(turn.start)) : null;
  const live = turn.end === null;
  return (
    <>
      {turn.prompt ? (
        <MessageScrollerItem scrollAnchor>
          <Message from="user" aria-label={s('c.prompt')} data-turn={index + 1}>
            <MessageContent>
              <Bubble>
                <BubbleContent>{redact ? <i className="text-muted-foreground">{s('c.hidden')}</i> : turn.prompt}</BubbleContent>
              </Bubble>
            </MessageContent>
          </Message>
        </MessageScrollerItem>
      ) : null}
      <MessageScrollerItem>
        <Message from="assistant" aria-label={s('c.reply')} data-turn-live={live || undefined}>
          <MessageContent>
            <MessageHeader>
              {turn.agent ? <AgentBadge agent={turn.agent} model={turn.model} /> : null}
              <span className="mono">
                <Clock iso={turn.start} seconds />
              </span>
              {dur !== null ? <span className="mono">{ms(dur)}</span> : null}
            </MessageHeader>
            <TurnThoughts turn={turn} />
            {steps.length > 0 ? (
              <Collapsible open={open} onOpenChange={() => ui.toggleTurn(id, index, count)} className="rounded-lg border bg-card/60" data-turn-steps>
                <CollapsibleTrigger className="group/steps flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <Icon n="chev" className="size-3.5 shrink-0 transition-transform group-aria-expanded/steps:rotate-90" />
                  <Icon n="wrench" className="size-3.5 shrink-0" />
                  <span>{steps.length === 1 ? s('tl.step1') : s('tl.steps', { n: steps.length })}</span>
                  {live ? <span className="pulse ml-auto inline-block size-2 rounded-full bg-running" aria-hidden /> : null}
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <Trace className="gap-0.5 border-t p-1.5">
                    {steps.map((st) => (
                      <StepRow key={st.e.seq} step={st} turnId={id} />
                    ))}
                  </Trace>
                </CollapsibleContent>
              </Collapsible>
            ) : null}
            {turn.reply ? (
              <TurnReply turn={turn} bare />
            ) : live ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
                <span className="pulse inline-block size-2 rounded-full bg-running" aria-hidden />
                {s('tl.working')}
              </p>
            ) : null}
          </MessageContent>
        </Message>
      </MessageScrollerItem>
    </>
  );
});

/** The floating button back to the live edge, with the number of events that arrived since the reader scrolled up. */
function JumpToLatest({ total }: { total: number }) {
  const s = useS();
  const { atBottom } = useMessageScroller();
  const [left, setLeft] = useState({ atBottom, total });
  // Remember how many events there were when the reader left the live edge (state from the last render, no effect).
  if (left.atBottom !== atBottom) setLeft({ atBottom, total });
  const fresh = atBottom ? 0 : Math.max(0, total - left.total);
  return <MessageScrollerButton aria-label={s('tl.latest')}>{fresh > 0 ? s('tl.jump', { n: fresh }) : s('tl.latest')}</MessageScrollerButton>;
}

/** The Agents page thread: the turns as chat messages in a Message Scroller. Follow or Auto-scroll keeps it at the live edge. */
function ChatThread({ turns, count, total, ended }: { turns: ShownTurn[]; count: number; total: number; ended: boolean }) {
  const s = useS();
  const [prefs] = usePrefs();
  const live = !ended;
  return (
    <MessageScrollerProvider autoScroll={live && (prefs.tlFollow || prefs.tlAuto)}>
      <MessageScroller data-chat-thread>
        <MessageScrollerViewport aria-label={s('tl.title')} className="rounded-md">
          <MessageScrollerContent className="mx-auto w-full max-w-3xl px-1 py-3">
            {turns.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">{s('tl.nochat')}</p> : null}
            {turns.map(({ t, i, events }) => (
              <ChatTurn key={t.key ?? t.start} turn={t} events={events} index={i} count={count} />
            ))}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <JumpToLatest total={total} />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

/* ------------------------------------------------------------------- panels */

function ToolButton({
  icon,
  label,
  tip,
  pressed,
  disabled,
  onClick,
}: {
  icon: IconName;
  label: string;
  tip: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      {/* The span keeps the tooltip working on a disabled button. */}
      <TooltipTrigger render={<span className="inline-flex" />}>
        <Button type="button" variant="secondary" data-pref aria-pressed={pressed} disabled={disabled} onClick={onClick}>
          <Icon n={icon} />
          {label}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

/** Follow and Auto-scroll, shared by the inline panel and the drawer through the preferences. */
function FollowControls({ ended }: { ended: boolean }) {
  const s = useS();
  const [prefs, setPrefs] = usePrefs();
  const live = !ended;
  const off = s('tl.off.t');
  return (
    <>
      <ToolButton
        icon="download"
        label={s('tl.follow')}
        tip={live ? s('tl.follow.t') : off}
        pressed={live && prefs.tlFollow}
        disabled={!live}
        onClick={() => setPrefs({ tlFollow: !prefs.tlFollow })}
      />
      <ToolButton
        icon="chevd"
        label={s('tl.auto')}
        tip={live ? s('tl.auto.t') : off}
        pressed={live && prefs.tlAuto}
        disabled={!live}
        onClick={() => setPrefs({ tlAuto: !prefs.tlAuto })}
      />
    </>
  );
}

/** The scrolling list with Follow, Auto-scroll and the "jump to latest" button. Used inline and in the drawer. */
function Scroller({ turns, count, total, ended, className }: { turns: ShownTurn[]; count: number; total: number; ended: boolean; className: string }) {
  const s = useS();
  const [prefs, setPrefs] = usePrefs();
  const live = !ended;
  const follow = live && prefs.tlFollow;
  const auto = live && prefs.tlAuto;
  const ref = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  // Number of events when the reader left the bottom. New events are `total - leftAt`.
  const [leftAt, setLeftAt] = useState(total);
  const seen = useRef(total);

  const toBottom = useCallback((smooth: boolean) => {
    const el = ref.current;
    if (!el) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !calm ? 'smooth' : 'auto' });
  }, []);

  // Turning Follow on (and opening a panel with it on) jumps to the newest line.
  useLayoutEffect(() => {
    if (follow) toBottom(false);
  }, [follow, toBottom]);

  // New events from a live update: Follow keeps the view pinned, Auto-scroll goes down once.
  useLayoutEffect(() => {
    if (total > seen.current) {
      if (follow) toBottom(false);
      else if (auto) toBottom(true);
    }
    seen.current = total;
  }, [total, follow, auto, toBottom]);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK;
    if (bottom !== atBottom) {
      setAtBottom(bottom);
      if (!bottom) setLeftAt(total);
    }
    // Scrolling up by hand ends Follow.
    if (!bottom && follow) setPrefs({ tlFollow: false });
  };

  const fresh = atBottom ? 0 : Math.max(0, total - leftAt);
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={ref}
        onScroll={onScroll}
        tabIndex={0}
        aria-label={s('tl.title')}
        className={`scrollbar-thin overflow-y-auto focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${className}`}
      >
        <TurnList turns={turns} count={count} />
      </div>
      {fresh > 0 ? (
        <Button type="button" variant="default" className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-md" onClick={() => toBottom(true)}>
          <Icon n="chevd" />
          {s('tl.jump', { n: fresh })}
        </Button>
      ) : null}
    </div>
  );
}

export interface TimelineViewerProps {
  turns: ShownTurn[];
  /** Number of turns before the search filter. */
  count: number;
  total: number;
  ended: boolean;
  /** True while a search is active. */
  searching: boolean;
  /** Title row of the drawer: tool, session id, repo and the live badge. */
  head: React.ReactNode;
  /** The Agents page: the turns render as a chat thread that takes the height of its parent and is the page's only scroll area. */
  fill?: boolean;
}

/**
 * The turn list in an inline panel and in a right-side drawer. Both render from the same `turns` and the same UI state, so
 * opening the drawer shows what the page shows; rows arriving over the stream change neither the state nor the drawer.
 */
export function TimelineViewer({ turns, count, total, ended, searching, head, fill = false }: TimelineViewerProps) {
  const s = useS();
  const [full, setFull] = useState(false);
  const ui = useUiState(searching);
  return (
    <UiContext.Provider value={ui}>
      <div className={fill ? 'flex min-h-0 flex-1 flex-col gap-2' : 'space-y-2'}>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">{s('tl.order')}</span>
          <div className="ml-auto flex flex-wrap items-center gap-2" role="toolbar" aria-label={s('d.tl')}>
            <FollowControls ended={ended} />
            <ToolButton icon="ext" label={s('tl.full')} tip={s('tl.full.t')} onClick={() => setFull(true)} />
          </div>
        </div>
        {fill ? (
          <ChatThread turns={turns} count={count} total={total} ended={ended} />
        ) : (
          <Scroller turns={turns} count={count} total={total} ended={ended} className="max-h-[60vh] min-h-48 rounded-md border p-2" />
        )}
      </div>
      <Dialog open={full} onOpenChange={setFull}>
        {/* data-side switches the animate-ui popup from the centered flip-in to a slide in from the right edge. */}
        <DialogContent
          data-side="right"
          showCloseButton={false}
          aria-describedby={undefined}
          className="top-0 right-0 left-auto flex h-dvh w-[min(78vw,1200px)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none rounded-l-xl border-l p-0 shadow-2xl sm:max-w-none"
        >
          <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3">
            <DialogTitle className="flex min-w-0 flex-wrap items-center gap-2 text-[15px] font-semibold">
              <span className="sr-only">{s('d.tl')}: </span>
              {head}
            </DialogTitle>
            <div className="ml-auto flex flex-wrap items-center gap-2" role="toolbar" aria-label={s('d.tl')}>
              <FollowControls ended={ended} />
              <Button type="button" variant="ghost" size="icon-sm" aria-label={s('tl.close')} title={`${s('tl.exit.t')}`} onClick={() => setFull(false)}>
                <Icon n="x" />
              </Button>
            </div>
          </header>
          <div className="flex min-h-0 flex-1 flex-col p-3">
            <Scroller turns={turns} count={count} total={total} ended={ended} className="h-full pr-1" />
          </div>
        </DialogContent>
      </Dialog>
    </UiContext.Provider>
  );
}
