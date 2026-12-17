'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { ArchiveIcon, ArchiveRestoreIcon, MoreHorizontalIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@acc/ui/components/dropdown-menu';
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
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { AgentBadge } from '@/components/common/agent-badge';
import { StatusBadge, type StatusKind } from '@/components/common/status-badge';
import { askNotificationPermissionOnce } from '@/components/layout/agent-approvals';
import { answerPermission, cancelAgentTurn, resumeAgentSession, sendAgentPrompt, stopAgentSession } from '@/features/console/server/actions';
import type { AgentsPageData, SessionState } from '@/features/console/server/agents';
import { HandoffDialog, Participants } from './agent-parts';
import { agentRows } from './agent-select';
import { Composer } from './composer';
import { DeleteSessionsDialog, useSessionActions } from './session-actions';
import { SessionsSidebar, useSessionsColumn, useSessionsColumnShortcut } from './sessions-sidebar';
import { StartPanel } from './start-panel';
import { ChangesPanel } from './changes-panel';
import { ChildCards, ChildrenStrip, ParentLink } from './children-panel';
import { RunButtons } from './run-buttons';
import { RunDock } from './run-dock';
import { useRuns } from './use-runs';
import { SideChat } from './side-chat';
import { useChanges } from './use-changes';
import { WorktreeActions, WorktreeBadges, useWorktreeInfo } from './worktree-parts';
import { chooseAgent, composerState, leadingMention } from '@/features/console/lib/agent-pick';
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
/** `tabs` is the Sessions tab row, shown above the chat. */
export function AgentsView({ data, selected, tabs, children }: { data: AgentsPageData; selected: string | null; tabs?: ReactNode; children: ReactNode }) {
  const v = useV();
  const router = useRouter();
  const state = useSessionState(selected, data.state);
  // An unsent message is kept per session, so switching sessions or reloading does not lose it.
  const [draft, saveDraft] = useLocalSetting(`acc.draft.${selected ?? ''}`, '');
  const text = draft;
  const setText = useCallback((next: string | ((old: string) => string)) => saveDraft(typeof next === 'function' ? next(draft) : next), [draft, saveDraft]);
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
  // Ask before changes (default) or read-only, remembered per session. The new-session form can start a session read-only.
  const [approval, saveApproval] = useLocalSetting(`acc.approval.${selected ?? ''}`, '0');
  const readOnly = approval === '1';
  const setReadOnly = (on: boolean) => saveApproval(on ? '1' : '0');
  const [sessionsOpen, toggleSessions] = useSessionsColumn();
  useSessionsColumnShortcut(toggleSessions);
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
  // The message box says in words why it cannot send now; typing a draft stays possible unless the session takes no messages at all.
  const placeholder = composer_state === 'off' ? v('acp_ph_off') : v('acp_ph_card');
  const reason =
    composer_state === 'waiting'
      ? v('acp_ph_waiting')
      : composer_state === 'working'
        ? v('acp_ph_working')
        : composer_state === 'queued'
          ? queued?.waitingLabel
            ? v('acp_ph_queued', { agent: queued.label, other: queued.waitingLabel })
            : v('acp_ph_working')
          : composer_state === 'off'
            ? state?.resumable
              ? v('acp_reason_resume')
              : state?.hosted
                ? v('acp_reason_ended')
                : v('acp_reason_other')
            : null;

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
  const fillComposer = useCallback(
    (block: string) => {
      setText((old) => (old.trim() ? `${old.trimEnd()}\n\n${block}` : block));
      composer.current?.focus();
    },
    [setText]
  );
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

  const pickerRows = agentRows(data.agents, data.offAgents, state?.participants ?? []);
  const gone = useSessionActions(() => router.push('/console'));
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    // Like the sub-navigation of Library and Settings: flush with the shell, a sticky column on the left, the page next to it.
    <div data-page="agents" className="-m-6 flex h-[calc(100svh-3.25rem)] min-h-[480px]">
      <SessionsSidebar data={data} selected={selected} open={sessionsOpen} onToggle={toggleSessions} />
      <div className="flex min-w-0 flex-1 flex-col p-6">
        {tabs}
        <Card size="flat" render={<section />} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-label={v('acp_back_aria')}>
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
                        <R kind="repo">{item.repo}</R>
                      </span>
                    ) : null}
                    {item?.branch && !state.worktree ? (
                      <span className="mono font-normal text-muted-foreground">
                        {' · '}
                        {item.branch}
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
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={v('acp_more')} data-session-menu />}>
                      <MoreHorizontalIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {item?.archivedAt ? (
                        <DropdownMenuItem onClick={() => gone.restore([selected])}>
                          <ArchiveRestoreIcon /> {v('acp_restore')}
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onClick={() => gone.archive([selected])}>
                          <ArchiveIcon /> {v('acp_archive')}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
                        <Trash2Icon /> {v('acp_delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
              <ResizablePanelGroup orientation={narrow ? 'vertical' : 'horizontal'} className="min-h-0 flex-1">
                <ResizablePanel id="agent-chat" minSize="30%">
                  <div className="flex h-full min-h-0 flex-col">
                    {/* The timeline is the one scroll area of the chat: header and composer stay put around it. */}
                    <div className="flex min-h-0 flex-1 flex-col">{children}</div>
                    {state.permissions.length > 0 || state.children.length > 0 ? (
                      <div className="max-h-[40%] shrink-0 space-y-2 overflow-y-auto border-t px-4 py-2">
                        {state.permissions.length > 0 ? (
                          <ul className="mx-auto w-full max-w-3xl space-y-2" aria-label={v('acp_approvals_aria')} aria-live="polite">
                            {state.permissions.map((card) => (
                              <PermissionCard key={card.id} card={card} busy={pending} onAnswer={(id, decision) => run(() => answerPermission(id, decision))} />
                            ))}
                          </ul>
                        ) : null}
                        <ChildCards kids={state.children} onChanged={() => router.refresh()} />
                      </div>
                    ) : null}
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
                    {note ? (
                      <p className="shrink-0 border-t px-4 pt-2 text-xs text-destructive" role="alert">
                        {note}
                      </p>
                    ) : null}
                    {state.queue.length > 0 ? (
                      <p className="flex shrink-0 items-center gap-1.5 border-t px-4 pt-2 text-xs text-muted-foreground" role="status" data-acp-queue>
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
                    <Composer
                      sessionId={selected}
                      value={text}
                      onChange={setText}
                      onSend={send}
                      onStop={() => run(() => cancelAgentTurn(selected))}
                      textarea={composer}
                      state={composer_state}
                      working={working && state.hosted}
                      interactive={state.hosted && live}
                      pending={pending}
                      placeholder={placeholder}
                      reason={reason}
                      agents={pickerRows}
                      agent={agent}
                      onAgent={(id) => {
                        saveAgent(id);
                        // Choosing an agent after typing `@name` removes the mention, so the picker is what decides.
                        if (mention) setText((old) => old.replace(/^\s*@[A-Za-z][\w-]*[:,]?\s*/, ''));
                      }}
                      mention={mention}
                      models={member?.models ?? null}
                      model={savedModel}
                      fixedModel={member?.model ?? null}
                      onModel={saveModel}
                      readOnly={readOnly}
                      onReadOnly={setReadOnly}
                      contextPct={state.contextPct}
                      files={changes.data?.files ?? []}
                      onReview={() => setChangesOpen(true)}
                    />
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
              {item ? (
                <DeleteSessionsDialog
                  sessions={[item]}
                  open={deleteOpen}
                  onOpenChange={setDeleteOpen}
                  busy={gone.pending}
                  onConfirm={(withChildren) => gone.remove([selected], withChildren)}
                />
              ) : null}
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
    </div>
  );
}
