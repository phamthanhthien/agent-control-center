'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { Button } from '@acc/ui/components/button';
import { Label } from '@acc/ui/components/label';
import { Textarea } from '@acc/ui/components/textarea';
import { Card } from '@acc/ui/components/card';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@acc/ui/components/alert-dialog';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@acc/ui/components/resizable';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { AgentBadge } from '@/components/common/agent-badge';
import { Segmented } from '@/components/common/segmented';
import { StatusBadge, type StatusKind } from '@/components/common/status-badge';
import { Clock } from '@/components/common/sessions-common';
import { askNotificationPermissionOnce } from '@/components/layout/agent-approvals';
import { answerPermission, cancelAgentTurn, resumeAgentSession, sendAgentPrompt, startAgentSession, stopAgentSession } from '@/features/console/server/actions';
import type { AgentsPageData, AcpSessionItem, SessionState } from '@/features/console/server/agents';
import { AgentPicker, HandoffDialog, Participants } from './agent-parts';
import { ChangesPanel } from './changes-panel';
import { ChildCards, ChildrenStrip, ParentLink } from './children-panel';
import { RunButtons } from './run-buttons';
import { RunDock } from './run-dock';
import { useRuns } from './use-runs';
import { SideChat } from './side-chat';
import { useChanges } from './use-changes';
import { CleanupDialog, WorkspaceChoice, WorktreeActions, WorktreeBadges, useWorktreeInfo, type WorkspaceMode } from './worktree-parts';
import { chooseAgent, composerState, leadingMention } from '@/features/console/lib/agent-pick';
import { branchSuffix, defaultBranchName } from '@/features/console/lib/branch-name';
import { subscribeAcp } from '@/lib/acp-live-client';
import { useLocalSetting, useMediaQuery } from '@/lib/local-setting';
import { useV } from '@/lib/i18n/use-i18n';
import type { V4Key } from '@/lib/i18n/v4';

type Decision = 'allow_once' | 'allow_session' | 'reject';
type Card = SessionState['permissions'][number];

const KIND_LABEL: Record<string, V4Key> = {
  edit: 'acp_kind_edit',
  delete: 'acp_kind_delete',
  move: 'acp_kind_move',
  execute: 'acp_kind_execute',
  delegate: 'acp_kind_delegate',
  fetch: 'acp_kind_fetch',
  read: 'acp_kind_read',
  other: 'acp_kind_other',
};

export function statusKind(status: string): StatusKind {
  if (status === 'running' || status === 'waiting_permission') return 'running';
  if (status === 'error') return 'error';
  if (status === 'idle') return 'synced';
  return 'disabled';
}

export function statusKey(state: SessionState): V4Key {
  if (state.hostState === 'waiting_permission') return 'acp_st_waiting';
  if (state.hostState === 'running') return 'acp_st_working';
  if (state.hostState === 'idle') return 'acp_st_ready';
  if (state.hostState === 'starting') return 'acp_st_starting';
  if (state.status === 'ended') return 'acp_st_ended';
  if (state.status === 'error') return 'acp_st_error';
  return state.turnOpen ? 'acp_st_working' : 'acp_st_ready';
}

/** Cards and host state of one session, from the shared /api/acp/stream subscription. The timeline streams over /api/live/stream. */
export function useSessionState(id: string | null, initial: SessionState | null): SessionState | null {
  const [state, setState] = useState<SessionState | null>(initial);
  useEffect(() => {
    if (!id) return;
    return subscribeAcp({ session: id, state: (data) => setState(data as SessionState) });
  }, [id]);
  return id && state?.id === id ? state : id ? initial : null;
}

export function PermissionCard({ card, onAnswer, busy }: { card: Card; onAnswer: (id: string, decision: Decision) => void; busy: boolean }) {
  const v = useV();
  const kind = card.kind ?? 'other';
  if (card.status !== 'pending') {
    const text = v(
      card.status === 'cancelled'
        ? 'acp_card_cancelled'
        : card.status === 'rejected'
          ? 'acp_card_rejected'
          : card.decision === 'allow_session'
            ? 'acp_card_always'
            : 'acp_card_once'
    );
    return (
      <li className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-xs text-muted-foreground" data-permission={card.status}>
        <Icon n={card.status === 'allowed' ? 'check' : 'minus'} />
        <span className="font-medium text-foreground">{text}</span>
        <span className="min-w-0 truncate">
          <R>{card.title}</R>
        </span>
        {card.agentId ? <AgentBadge agent={card.agentId} /> : null}
        {card.decidedBy ? <span className="ml-auto">{card.decidedBy}</span> : null}
      </li>
    );
  }
  return (
    <li className="rounded-lg border border-primary/40 bg-primary/5 p-3" data-permission="pending" aria-label={v('acp_card_aria', { title: card.title })}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge kind="drift">
          <Icon n="shield" />
          {v('acp_card_needed')}
        </StatusBadge>
        <span className="text-xs text-muted-foreground">{KIND_LABEL[kind] ? v(KIND_LABEL[kind]) : kind}</span>
        {card.agentId ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-permission-agent={card.agentId}>
            {v('acp_asked_by')}
            <AgentBadge agent={card.agentId} />
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-[13px] font-medium">
        <R>{card.title}</R>
      </p>
      {card.detail ? (
        <pre className="mono mt-1.5 overflow-x-auto rounded-md bg-muted px-2.5 py-1.5 text-xs whitespace-pre-wrap">
          <R>{card.detail}</R>
        </pre>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="compact" disabled={busy} onClick={() => onAnswer(card.id, 'allow_once')}>
          {v('acp_allow_once')}
        </Button>
        <Button size="compact" variant="secondary" disabled={busy} onClick={() => onAnswer(card.id, 'allow_session')} title={v('acp_allow_session_hint')}>
          {v('acp_allow_session')}
        </Button>
        <Button size="compact" variant="outline" disabled={busy} onClick={() => onAnswer(card.id, 'reject')}>
          {v('acp_reject')}
        </Button>
      </div>
    </li>
  );
}

function StartPanel({ data }: { data: AgentsPageData }) {
  const v = useV();
  const router = useRouter();
  const startable = data.agents.filter((a) => !a.problem);
  const [agent, setAgent] = useState(startable[0]?.id ?? data.agents[0]?.id ?? '');
  const [workspace, setWorkspace] = useState(data.workspaces[0]?.id ?? '');
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const busyRepo = (data.liveByWorkspace[workspace] ?? 0) > 0;
  // A worktree is the default when another session already runs in this repo, until the person picks one.
  const [picked, setPicked] = useState<WorkspaceMode | null>(null);
  const mode: WorkspaceMode = picked ?? (busyRepo ? 'worktree' : 'current');
  const [suffix] = useState(branchSuffix);
  const [branchEdit, setBranchEdit] = useState<string | null>(null);
  const branch = branchEdit ?? defaultBranchName(prompt, suffix);
  const [base, setBase] = useState('');
  const chosen = data.agents.find((a) => a.id === agent);
  const begin = () => {
    setError('');
    askNotificationPermissionOnce();
    start(async () => {
      const result = await startAgentSession({
        agent,
        workspaceId: workspace,
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        ...(mode === 'worktree' ? { workspaceMode: 'worktree' as const, branch: branch.trim(), ...(base.trim() ? { base: base.trim() } : {}) } : {}),
      });
      if (result.ok && result.sessionId) router.push(`/console?session=${encodeURIComponent(result.sessionId)}`);
      else setError(result.message);
    });
  };
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4" data-acp-start>
      <section className="w-full max-w-xl space-y-4" aria-labelledby="h-new">
        <div>
          <h2 id="h-new" className="text-lg font-semibold">
            {v('acp_new')}
          </h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {v('acp_pick_hint')} {v('acp_intro')}{' '}
            <Link href="/sessions" className="text-primary hover:underline">
              {v('nav_sessions')}
            </Link>
            .
          </p>
        </div>
        <div>
          <Label htmlFor="acp-ws" className="lbl mb-1.5 block">
            {v('acp_workspace')}
          </Label>
          <FormSelect
            id="acp-ws"
            value={workspace}
            triggerClassName="w-full"
            onValueChange={setWorkspace}
            options={data.workspaces.map((w) => ({ value: w.id, label: <R kind="repo">{w.id}</R> }))}
          />
        </div>
        <WorkspaceChoice mode={mode} onMode={setPicked} branch={branch} onBranch={setBranchEdit} base={base} onBase={setBase} busyRepo={busyRepo} />
        <div>
          <p className="lbl mb-1.5" id="acp-agent-l">
            {v('acp_agent')}
          </p>
          <Segmented
            value={agent}
            onValueChange={setAgent}
            aria-labelledby="acp-agent-l"
            className="flex w-full flex-wrap"
            options={data.agents.map((a) => ({
              value: a.id,
              label: (
                <span className="inline-flex items-center gap-1.5">
                  {a.label}
                  {a.untested ? (
                    <span className="rounded bg-muted-foreground/15 px-1 text-[10px] font-normal text-foreground/80">{v('acp_untested')}</span>
                  ) : null}
                </span>
              ),
              disabled: Boolean(a.problem),
            }))}
          />
          {data.agents.length === 0 ? <p className="mt-1.5 text-xs text-muted-foreground">{v('acp_no_agents')}</p> : null}
          {chosen?.problem ? <p className="mt-1.5 text-xs text-destructive">{chosen.problem}</p> : null}
          {chosen?.untested ? <p className="mt-1.5 text-xs text-muted-foreground">{v('acp_untested_hint')}</p> : null}
        </div>
        <div>
          <Label htmlFor="acp-first" className="lbl mb-1.5 block">
            {v('acp_first_prompt')}
          </Label>
          <Textarea
            id="acp-first"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !pending && workspace && agent && !chosen?.problem) {
                e.preventDefault();
                begin();
              }
            }}
            className="max-h-48 overflow-y-auto p-2.5 text-[13px]"
          />
        </div>
        {error ? (
          <p className="text-xs whitespace-pre-wrap text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <Button disabled={pending || !workspace || !agent || Boolean(chosen?.problem) || (mode === 'worktree' && !branch.trim())} onClick={begin}>
          <Icon n="play" />
          {pending ? v('acp_starting') : v('acp_start')}
        </Button>
      </section>
    </div>
  );
}

function SessionList({ sessions, selected }: { sessions: AcpSessionItem[]; selected: string | null }) {
  const v = useV();
  if (sessions.length === 0) return <p className="px-1 text-xs text-muted-foreground">{v('acp_none')}</p>;
  return (
    <ul className="space-y-1" aria-label={v('acp_sessions_aria')}>
      {sessions.map((s) => (
        <li key={s.id} className={s.depth > 0 ? (s.depth > 1 ? 'ml-8 border-l pl-1.5' : 'ml-4 border-l pl-1.5') : undefined} data-session-depth={s.depth}>
          <Link
            href={`/console?session=${encodeURIComponent(s.id)}`}
            aria-current={s.id === selected ? 'page' : undefined}
            className="block rounded-md border border-transparent px-2.5 py-2 text-xs hover:bg-accent aria-[current=page]:border-primary/40 aria-[current=page]:bg-accent"
          >
            <span className="flex items-center gap-2">
              <span
                className={`inline-block size-2 shrink-0 rounded-full ${s.status === 'running' ? 'pulse bg-running' : s.status === 'error' ? 'bg-error' : s.status === 'ended' ? 'border border-muted-foreground/50' : 'bg-synced'}`}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.title ?? s.id}</span>
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 pl-4 text-muted-foreground">
              <span className="shrink-0">
                {s.participants.length > 1 ? s.participants.map((p) => p.label).join(' + ') : (s.participants[0]?.label ?? s.agent)}
              </span>
              {s.worktree ? <Icon n="gitbranch" className="shrink-0" /> : null}
              {s.kind === 'child' ? <Icon n="arrow" className="shrink-0" /> : null}
              <span aria-hidden>·</span>
              <span className="mono min-w-0 flex-1 truncate">
                <R kind="repo">{s.workspace}</R>
              </span>
              <span className="shrink-0">
                <Clock iso={s.lastEventAt} />
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const CHANGES_OPEN_KEY = 'acc.changes.open';

/** Whether the Changes panel is open, remembered per browser. It starts closed on the server and takes the saved choice after hydration. */
function useChangesOpen(): [boolean, (next: boolean | ((old: boolean) => boolean)) => void] {
  const [saved, save] = useLocalSetting(CHANGES_OPEN_KEY, '0');
  const open = saved === '1';
  const update = useCallback((next: boolean | ((old: boolean) => boolean)) => save((typeof next === 'function' ? next(open) : next) ? '1' : '0'), [open, save]);
  return [open, update];
}

/**
 * The Agents page: start a session with an agent, chat, answer approval cards, stop. The step list under the header is the
 * Sessions timeline of the same session (passed in as `children`, streamed live by its own component).
 */
export function AgentsView({ data, selected, children }: { data: AgentsPageData; selected: string | null; children: ReactNode }) {
  const v = useV();
  const router = useRouter();
  const state = useSessionState(selected, data.state);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const composer = useRef<HTMLTextAreaElement>(null);
  const live = state ? state.status !== 'ended' && state.hostState !== 'stopped' && state.hostState !== 'error' : false;
  // Any agent working keeps Cancel visible; the composer only waits for the agent the message goes to.
  const working = state?.hostState === 'running' || state?.hostState === 'waiting_permission' || (state?.hostState === null && state?.turnOpen === true);

  // Who the next message goes to: an @mention, else the pick saved for this session, else the agent that answered last.
  const startable = data.agents.filter((a) => !a.problem).map((a) => a.id);
  const participantIds = state?.participants.map((p) => p.agent) ?? [];
  const [savedAgent, saveAgent] = useLocalSetting(`acc.agent.pick.${selected ?? ''}`, '');
  const mention = leadingMention(text, [...new Set([...startable, ...participantIds])]);
  const agent = chooseAgent({ mention, saved: savedAgent, last: state?.lastAgent ?? null, participants: participantIds, startable });
  const member = state?.participants.find((p) => p.agent === agent);
  const [savedModel, saveModel] = useLocalSetting(`acc.agent.model.${selected ?? ''}.${agent}`, '');
  const [readOnly, setReadOnly] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [stopAllOpen, setStopAllOpen] = useState(false);
  const liveKids = state?.children.filter((kid) => kid.live && kid.hosted).length ?? 0;
  // The list on the left is rendered by the server: a child that appears (or a parent that is stopped) needs a new read of it.
  const kidsKey = state ? state.children.map((kid) => `${kid.id}:${kid.live ? 1 : 0}`).join(',') : '';
  const lastKids = useRef(kidsKey);
  useEffect(() => {
    if (lastKids.current === kidsKey) return;
    lastKids.current = kidsKey;
    router.refresh();
  }, [kidsKey, router]);
  // "Reply" on a child card opens the child with the message box focused.
  const wantsReply = useSearchParams().get('reply') === '1';
  const queued = state?.queue.find((item) => item.agent === agent) ?? null;
  const waiting = state?.permissions.filter((card) => card.status === 'pending') ?? [];
  const composer_state = composerState({
    hosted: Boolean(state?.hosted),
    live,
    agentWorking: member?.working ?? false,
    agentQueued: Boolean(queued),
    waitingCard: waiting.length > 0,
    agentLive: member?.live ?? false,
  });
  const canChat = composer_state === 'ready';

  const run = useCallback(
    (action: () => Promise<{ ok: boolean; message: string }>, after?: () => void) => {
      setNote('');
      start(async () => {
        const result = await action();
        if (!result.ok) setNote(result.message);
        else after?.();
        router.refresh();
      });
    },
    [router]
  );

  useEffect(() => {
    if (wantsReply && canChat) composer.current?.focus();
  }, [wantsReply, canChat, selected]);

  const send = () => {
    const value = text.trim();
    if (!value || !selected || !canChat) return;
    askNotificationPermissionOnce();
    // The picker decides the agent unless the text names one; the model is sent only when the person chose one for this agent.
    run(
      () =>
        sendAgentPrompt({
          sessionId: selected,
          text: value,
          agent,
          ...(savedModel && !mention && member?.models?.some((m) => m.value === savedModel) ? { model: savedModel } : {}),
          ...(readOnly ? { readOnly: true } : {}),
        }),
      () => setText('')
    );
  };

  // Smart Run: the commands of the session folder and the runs. The dock sits under the timeline, the buttons in the header.
  const runs = useRuns(selected && state ? selected : null);
  const [runFocus, setRunFocus] = useState<{ commandId: string; n: number } | null>(null);
  const [dockSaved, saveDock] = useLocalSetting('acc.runs.dock', '1');
  const openRun = useCallback(
    (commandId: string) => {
      setRunFocus((old) => ({ commandId, n: (old?.n ?? 0) + 1 }));
      saveDock('1');
    },
    [saveDock]
  );
  const fillComposer = useCallback((block: string) => {
    setText((old) => (old.trim() ? `${old.trimEnd()}\n\n${block}` : block));
    composer.current?.focus();
  }, []);
  const sendNow = useCallback(
    async (block: string) => {
      if (!selected) return false;
      const result = await sendAgentPrompt({ sessionId: selected, text: block });
      router.refresh();
      return result.ok;
    },
    [selected, router]
  );

  const [infoTick, setInfoTick] = useState(0);
  const worktreeInfo = useWorktreeInfo(state?.worktree && !live ? selected : null, `${infoTick}:${state?.worktree?.state ?? ''}`);

  // The Changes panel: open or closed is remembered, and Alt+Shift+C flips it. Its list is read again when the session state that the
  // live stream pushes moves (an edit landed, a turn ended), after a short debounce.
  const [changesOpen, setChangesOpen] = useChangesOpen();
  // Below the `lg` breakpoint the page stacks, so the panel goes under the chat instead of beside it.
  const narrow = useMediaQuery('(max-width: 1023px)');
  const changesSignal = state ? `${state.edits}:${state.hostState ?? ''}:${state.turnOpen ? 1 : 0}:${state.status}` : '';
  const changes = useChanges(selected && state ? selected : null, changesSignal);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyC') {
        e.preventDefault();
        setChangesOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setChangesOpen]);
  const item = data.sessions.find((s) => s.id === selected) ?? null;

  // The side chat drawer: Alt+Shift+S flips it. Answers can be copied into the composer of this session.
  const [sideOpen, setSideOpen] = useState(false);
  useEffect(() => {
    if (!selected || !state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyS') {
        e.preventDefault();
        setSideOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, state]);
  const insertIntoMain = (answer: string) => {
    setText((old) => (old.trim() ? `${old.replace(/\s+$/, '')}\n\n${answer}` : answer));
    setSideOpen(false);
    window.setTimeout(() => composer.current?.focus(), 0);
  };

  // Keep the timeline pinned to the newest row while the reader is at the bottom; scrolling up stops it.
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    pinned.current = true;
    const box = scroller.current;
    const content = inner.current;
    if (!box || !content) return;
    const toEnd = () => {
      if (pinned.current) box.scrollTop = box.scrollHeight;
    };
    toEnd();
    const watcher = new ResizeObserver(toEnd);
    watcher.observe(content);
    return () => watcher.disconnect();
  }, [selected, state ? 1 : 0]);

  return (
    <div data-page="agents" className="mx-auto flex max-w-[1440px] flex-col gap-4 lg:h-[calc(100vh-3.25rem-3rem)] lg:min-h-[480px] lg:flex-row">
      <aside className="flex min-h-0 shrink-0 flex-col gap-3 lg:w-[260px]" aria-label={v('acp_title')}>
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">{v('acp_title')}</h1>
        </div>
        <Button
          variant={selected ? 'secondary' : 'default'}
          className="w-full justify-center"
          render={<Link href="/console" aria-current={selected ? undefined : 'page'} />}
          nativeButton={false}
        >
          <Icon n="plus" />
          {v('acp_new')}
        </Button>
        <CleanupDialog
          items={data.cleanup}
          orphans={data.orphans}
          trigger={(open) => (
            <Button variant="outline" size="compact" className="w-full justify-center" onClick={open} data-acp-cleanup>
              <Icon n="gitbranch" />
              {v('acp_wt_cleanup')}
              {data.cleanup.length + data.orphans.length > 0 ? (
                <span className="text-muted-foreground">({data.cleanup.length + data.orphans.length})</span>
              ) : null}
            </Button>
          )}
        />
        <section aria-labelledby="h-list" className="flex min-h-0 flex-1 flex-col gap-1.5">
          <h2 id="h-list" className="lbl">
            {v('acp_sessions')}
          </h2>
          <div className="max-h-64 min-h-0 flex-1 overflow-y-auto lg:max-h-none">
            <SessionList sessions={data.sessions} selected={selected} />
          </div>
        </section>
      </aside>
      <Card size="flat" render={<section />} className="flex min-h-[70vh] min-w-0 flex-1 flex-col overflow-hidden lg:min-h-0" aria-label={v('acp_back_aria')}>
        {!selected ? (
          <StartPanel data={data} />
        ) : !state ? (
          <p className="p-6 text-[13px] text-muted-foreground">{v('acp_missing')}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5" data-acp-state={state.hostState ?? state.status}>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold">
                  {state.participants.length === 0 ? (item?.agent ?? '') : ''}
                  {item && state.participants.length === 0 ? <span className="font-normal text-muted-foreground"> · </span> : null}
                  {item ? (
                    <span className="mono font-normal">
                      <R kind="repo">{item.workspace}</R>
                    </span>
                  ) : null}
                </p>
                <Participants state={state} />
                {state.kind === 'child' ? <ParentLink parent={state.parent} readonly={state.readonly} /> : null}
                <ChildrenStrip kids={state.children} />
                {item?.title ? (
                  <p className="truncate text-xs text-muted-foreground">
                    <R>{item.title}</R>
                  </p>
                ) : null}
                {state.worktree ? <WorktreeBadges worktree={state.worktree} /> : null}
              </div>
              <StatusBadge kind={statusKind(state.hostState ?? state.status)}>{v(statusKey(state))}</StatusBadge>
              {!state.hosted && live ? <span className="text-xs text-muted-foreground">{v('acp_other_process')}</span> : null}
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                <RunButtons sessionId={selected} runs={runs} onOpen={openRun} />
                <Button
                  size="compact"
                  variant={changesOpen ? 'secondary' : 'outline'}
                  aria-pressed={changesOpen}
                  title={v('chg_toggle_hint', { key: 'Alt+Shift+C' })}
                  onClick={() => setChangesOpen((open) => !open)}
                  data-changes-toggle
                >
                  <Icon n="gitcompare" />
                  {v('chg_toggle', { n: changes.data?.files?.length ?? 0 })}
                </Button>
                {state.hosted && live ? (
                  <Button size="compact" variant="outline" disabled={pending} onClick={() => setHandoffOpen(true)} data-acp-handoff>
                    <Icon n="arrow" />
                    {v('acp_handoff')}
                  </Button>
                ) : null}
                <Button
                  size="compact"
                  variant={sideOpen ? 'secondary' : 'outline'}
                  aria-pressed={sideOpen}
                  title={v('sc_open_hint', { key: 'Alt+Shift+S' })}
                  onClick={() => setSideOpen((open) => !open)}
                  data-side-toggle
                >
                  <Icon n="messages" />
                  {v('sc_open')}
                </Button>
                {state.hosted && working ? (
                  <Button size="compact" variant="secondary" disabled={pending} onClick={() => run(() => cancelAgentTurn(selected))}>
                    {v('acp_cancel_turn')}
                  </Button>
                ) : null}
                {state.resumable ? (
                  <Button size="compact" disabled={pending} title={v('acp_resume_hint')} onClick={() => run(() => resumeAgentSession(selected))}>
                    <Icon n="play" />
                    {v('acp_resume')}
                  </Button>
                ) : null}
                {state.worktree && !live ? (
                  <WorktreeActions sessionId={selected} worktree={state.worktree} info={worktreeInfo} onDone={() => setInfoTick((n) => n + 1)} />
                ) : null}
                {state.hosted && live ? (
                  <Button
                    size="compact"
                    variant="destructive"
                    disabled={pending}
                    onClick={() => (liveKids > 0 ? setStopAllOpen(true) : run(() => stopAgentSession(selected)))}
                    data-acp-stop
                  >
                    <Icon n="stop" />
                    {v('acp_stop')}
                  </Button>
                ) : null}
              </div>
            </div>
            <ResizablePanelGroup orientation={narrow ? 'vertical' : 'horizontal'} className="min-h-0 flex-1">
              <ResizablePanel id="agent-chat" minSize="30%">
                <div className="flex h-full min-h-0 flex-col">
                  <div
                    ref={scroller}
                    className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
                    onScroll={(e) => {
                      const box = e.currentTarget;
                      pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
                    }}
                  >
                    <div ref={inner} className="space-y-3">
                      {state.permissions.length > 0 ? (
                        <ul className="space-y-2" aria-label={v('acp_approvals_aria')} aria-live="polite">
                          {state.permissions.map((card) => (
                            <PermissionCard key={card.id} card={card} busy={pending} onAnswer={(id, decision) => run(() => answerPermission(id, decision))} />
                          ))}
                        </ul>
                      ) : null}
                      {children}
                      <ChildCards kids={state.children} onChanged={() => router.refresh()} />
                    </div>
                  </div>
                  <RunDock
                    sessionId={selected}
                    runs={runs}
                    focus={runFocus}
                    open={dockSaved === '1'}
                    onOpenChange={(next) => saveDock(next ? '1' : '0')}
                    onFill={fillComposer}
                    canSend={canChat}
                    sendNow={sendNow}
                  />
                  <div className="shrink-0 border-t bg-background px-4 py-3">
                    {note ? (
                      <p className="mb-2 text-xs text-destructive" role="alert">
                        {note}
                      </p>
                    ) : null}
                    <Label htmlFor="acp-chat" className="sr-only">
                      {v('acp_message_aria')}
                    </Label>
                    {state.queue.length > 0 ? (
                      <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground" role="status" data-acp-queue>
                        <Icon n="clock" />
                        {state.queue
                          .map((item) =>
                            item.waitingLabel
                              ? v('acp_queue_note', { agent: item.label, other: item.waitingLabel })
                              : v('acp_queue_note_plain', { agent: item.label })
                          )
                          .join(' ')}
                      </p>
                    ) : null}
                    <div className="flex items-end gap-2">
                      <Textarea
                        id="acp-chat"
                        ref={composer}
                        rows={2}
                        value={text}
                        disabled={!canChat}
                        placeholder={
                          composer_state === 'ready'
                            ? member
                              ? v('acp_ph_ready_agent', { agent: member.label })
                              : v('acp_ph_ready')
                            : composer_state === 'waiting'
                              ? v('acp_ph_waiting')
                              : composer_state === 'queued' && queued
                                ? queued.waitingLabel
                                  ? v('acp_ph_queued', { agent: queued.label, other: queued.waitingLabel })
                                  : v('acp_ph_working')
                                : composer_state === 'working'
                                  ? v('acp_ph_working')
                                  : v('acp_ph_off')
                        }
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            send();
                          }
                        }}
                        className="max-h-48 overflow-y-auto p-2.5 text-[13px]"
                      />
                      <Button disabled={!canChat || pending || !text.trim()} onClick={send}>
                        {v('acp_send')}
                      </Button>
                    </div>
                    {state.hosted && live ? (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <AgentPicker
                          agents={data.agents}
                          participants={state.participants}
                          agent={agent}
                          onAgent={(id) => {
                            saveAgent(id);
                            // Choosing an agent after typing `@name` removes the mention, so the picker is what decides.
                            if (mention) setText((old) => old.replace(/^\s*@[A-Za-z][\w-]*[:,]?\s*/, ''));
                          }}
                          model={savedModel}
                          onModel={saveModel}
                          readOnly={readOnly}
                          onReadOnly={setReadOnly}
                          mention={mention}
                          disabled={pending}
                        />
                        <span className="text-[11px] text-muted-foreground">{v('acp_mention_hint')}</span>
                      </div>
                    ) : null}
                  </div>
                </div>
              </ResizablePanel>
              {changesOpen && selected ? (
                <>
                  <ResizableHandle withHandle />
                  <ResizablePanel id="agent-changes" defaultSize={narrow ? '55%' : '44%'} minSize={narrow ? '25%' : '28%'} maxSize="75%">
                    <ChangesPanel sessionId={selected} changes={changes} signal={changesSignal} onClose={() => setChangesOpen(false)} />
                  </ResizablePanel>
                </>
              ) : null}
            </ResizablePanelGroup>
            <HandoffDialog
              sessionId={selected}
              agents={data.agents}
              participants={state.participants}
              last={state.lastAgent}
              open={handoffOpen}
              onOpenChange={setHandoffOpen}
              onDone={() => router.refresh()}
            />
            <AlertDialog open={stopAllOpen} onOpenChange={setStopAllOpen}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{v('ch_parent_stop_title', { n: liveKids })}</AlertDialogTitle>
                  <AlertDialogDescription>{v('ch_parent_stop_body')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <Button variant="outline" onClick={() => setStopAllOpen(false)}>
                    {v('ch_stop_cancel')}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={pending}
                    data-acp-stop-all
                    onClick={() => {
                      setStopAllOpen(false);
                      run(() => stopAgentSession(selected));
                    }}
                  >
                    {v('ch_parent_stop_ok')}
                  </Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <SideChat
              key={selected}
              parentId={selected}
              parentTarget={item?.agent ?? ''}
              agents={data.agents}
              open={sideOpen}
              onOpenChange={setSideOpen}
              onInsert={insertIntoMain}
            />
          </>
        )}
      </Card>
    </div>
  );
}
