import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { ArchiveIcon, ArchiveRestoreIcon, MoreHorizontalIcon, Trash2Icon } from 'lucide-react';
import type { AcpActionResult, AcpPage, AcpSessionItem, AcpSessionState } from '@acc/server-client/browser';
import { Icon } from '@/components/common/Icon';
import { LiveBadge, type LiveState } from '@/components/common/LiveBadge';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { useI18n } from '@/hooks/useI18n';
import { useLocalSetting, useMediaQuery } from '@/hooks/useLocalSetting';
import { useV } from '@/hooks/useT';
import { useAnswerPermissionMutation } from '@/services/mutations/acp/useAnswerPermissionMutation';
import { useSendPromptMutation } from '@/services/mutations/acp/useSendPromptMutation';
import { useSessionActionMutation } from '@/services/mutations/acp/useSessionActionMutation';
import { consoleKeys, useChildrenQuery } from '@/services/queries/console/useChildrenQuery';
import { useWorktreeInfoQuery } from '@/services/queries/console/useWorktreeInfoQuery';
import { chooseAgent, composerState, leadingMention } from '../lib/agent-pick';
import { agentRows } from '../lib/agent-rows';
import { isLive, isWorking, statusLabel, statusTone } from '../lib/session-status';
import { isGlobal } from '../lib/start-target';
import type { ThreadTurn } from '../lib/thread';
import { useChanges } from '../hooks/useChanges';
import { useRuns } from '../hooks/useRuns';
import { AgentBadge } from './AgentBadge';
import { ChangesPanel } from './ChangesPanel';
import { ChatThread } from './ChatThread';
import { ChildCards, ChildrenStrip, ParentLink } from './ChildrenPanel';
import { Composer } from './Composer';
import { PermissionCard } from './PermissionCard';
import { RunButtons } from './RunButtons';
import { RunDock } from './RunDock';
import { DeleteSessionsDialog, useSessionActions } from './SessionActions';
import { SideChat } from './SideChat';
import { WorktreeActions, WorktreeBadges } from './WorktreeParts';

const route = getRouteApi('/console');
const CHANGES_OPEN_KEY = 'acc.changes.open';

/**
 * One session of the Agents page (apps/web `AgentsView` with a session open): the header with status, Resume and Stop; the chat
 * thread; the approval cards; and the message box. Everything moves live over the ACP stream.
 */
export function SessionView({
  id,
  page,
  item,
  state,
  turns,
  live,
}: {
  id: string;
  page: AcpPage;
  item: AcpSessionItem | null;
  state: AcpSessionState;
  turns: ThreadTurn[];
  live: LiveState;
}) {
  const { t } = useI18n();
  const v = useV();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const wantsReply = route.useSearch().reply === 1;
  // An unsent message is kept per session (apps/web's key), so switching sessions or reloading does not lose it.
  const [text, setText] = useLocalSetting(`acc.draft.${id}`, '');
  const [note, setNote] = useState('');
  const composer = useRef<HTMLTextAreaElement>(null);
  const send = useSendPromptMutation();
  const action = useSessionActionMutation();
  const answer = useAnswerPermissionMutation(id);
  const pending = send.isPending || action.isPending;
  const gone = useSessionActions(() => void navigate({ to: '/console', search: {} }));
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [stopAllOpen, setStopAllOpen] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);

  const running = isLive(state);
  const working = isWorking(state);
  const startable = page.agents.filter((a) => !a.problem).map((a) => a.id);
  const participantIds = state.participants.map((p) => p.agent);
  const [savedAgent, saveAgent] = useLocalSetting(`acc.agent.pick.${id}`, '');
  const mention = leadingMention(text, [...new Set([...startable, ...participantIds])]);
  const agent = chooseAgent({ mention, saved: savedAgent, last: state.lastAgent, participants: participantIds, startable });
  const member = state.participants.find((p) => p.agent === agent);
  const [savedModel, saveModel] = useLocalSetting(`acc.agent.model.${id}.${agent}`, '');
  const [approval, saveApproval] = useLocalSetting(`acc.approval.${id}`, '0');
  const readOnly = approval === '1';
  const queued = state.queue.find((q) => q.agent === agent) ?? null;
  const waiting = state.permissions.filter((card) => card.status === 'pending');
  const mode = composerState({
    hosted: state.hosted,
    live: running,
    agentWorking: member?.working ?? false,
    agentQueued: Boolean(queued),
    waitingCard: waiting.length > 0,
    agentLive: member?.live ?? false,
  });
  const placeholder = mode === 'off' ? t('v.acp_ph_off') : t('v.acp_ph_card');
  const reason =
    mode === 'waiting'
      ? t('v.acp_ph_waiting')
      : mode === 'working'
        ? t('v.acp_ph_working')
        : mode === 'queued'
          ? queued?.waitingLabel
            ? t('v.acp_ph_queued', { agent: queued.label, other: queued.waitingLabel })
            : t('v.acp_ph_working')
          : mode === 'off'
            ? state.resumable
              ? t('v.acp_reason_resume')
              : state.hosted
                ? t('v.acp_reason_ended')
                : t('v.acp_reason_other')
            : null;

  // Children (a strip in the header, a card each under the chat) and the worktree of the session.
  const kids = useChildrenQuery(id).data;
  const children = kids?.children ?? [];
  const liveKids = children.filter((kid) => kid.live && kid.hosted).length;
  const worktree = useWorktreeInfoQuery(item?.worktree ? id : null, `${running ? 1 : 0}:${item?.branch ?? ''}`).data ?? null;

  // Runs: the commands of the session folder and the runs. The dock sits under the chat, the buttons in the header.
  const runs = useRuns(id);
  const [runFocus, setRunFocus] = useState<{ commandId: string; n: number } | null>(null);
  const [dockSaved, saveDock] = useLocalSetting('acc.runs.dock', '1');
  const openRun = useCallback(
    (commandId: string) => {
      setRunFocus((old) => ({ commandId, n: (old?.n ?? 0) + 1 }));
      saveDock('1');
    },
    [saveDock]
  );

  // The Changes panel: open or closed is remembered, and Alt+Shift+C flips it. Its list is read again (after a short debounce) when
  // the session state that the live stream pushes moves: an edit landed, or a turn ended.
  const [changesSaved, saveChanges] = useLocalSetting(CHANGES_OPEN_KEY, '0');
  const changesOpen = changesSaved === '1';
  const setChangesOpen = useCallback((next: boolean) => saveChanges(next ? '1' : '0'), [saveChanges]);
  useEffect(() => {
    if (window.location.hash === '#changes') setChangesOpen(true);
  }, [setChangesOpen]);
  const narrow = useMediaQuery('(max-width: 1023px)');
  const changesSignal = `${state.edits}:${state.hostState ?? ''}:${state.turnOpen ? 1 : 0}:${state.status}`;
  const changes = useChanges(id, changesSignal);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || !e.shiftKey || e.metaKey || e.ctrlKey) return;
      if (e.code === 'KeyC') {
        e.preventDefault();
        setChangesOpen(!changesOpen);
      } else if (e.code === 'KeyS') {
        e.preventDefault();
        setSideOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [changesOpen, setChangesOpen]);

  useEffect(() => {
    if (wantsReply && mode === 'ready') composer.current?.focus();
  }, [wantsReply, mode]);

  const fillComposer = (block: string) => {
    setText(text.trim() ? `${text.trimEnd()}\n\n${block}` : block);
    composer.current?.focus();
  };
  const sendNow = async (block: string) => {
    const result = await send.mutateAsync({ sessionId: id, text: block }).catch(() => null);
    return result?.ok === true;
  };
  const insertIntoMain = (answer: string) => {
    setText(text.trim() ? `${text.replace(/\s+$/, '')}\n\n${answer}` : answer);
    setSideOpen(false);
    window.setTimeout(() => composer.current?.focus(), 0);
  };

  const report = (result: AcpActionResult) => setNote(result.ok ? '' : result.message);
  const fail = (error: unknown) => setNote(error instanceof Error ? error.message : t('d.err.title'));

  const submit = () => {
    const value = text.trim();
    if (!value || mode !== 'ready') return;
    setNote('');
    send.mutate(
      {
        sessionId: id,
        text: value,
        agent,
        // The model goes only when the person chose one this agent offers; a mention picks the agent's own model.
        ...(savedModel && !mention && member?.models?.some((m) => m.value === savedModel) ? { model: savedModel } : {}),
        ...(readOnly ? { readOnly: true } : {}),
      },
      {
        onSuccess: (result) => {
          report(result);
          if (result.ok) setText('');
        },
        onError: fail,
      }
    );
  };
  const run = (kind: 'cancel' | 'stop' | 'resume') => {
    setNote('');
    action.mutate({ id, action: kind }, { onSuccess: report, onError: fail });
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5" data-acp-state={state.hostState ?? state.status}>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold">
            {item ? (
              isGlobal(item.workspace) ? (
                <span className="inline-flex items-center gap-1">
                  <Icon n="globe" className="size-3.5" />
                  {t('v.acp_global')}
                </span>
              ) : (
                <span className="mono font-normal">
                  <R kind="repo">{item.repo}</R>
                </span>
              )
            ) : null}
            {item?.branch && !worktree ? <span className="mono font-normal text-muted-foreground"> · {item.branch}</span> : null}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1" data-participants>
            {state.participants.map((p) => (
              <AgentBadge key={p.agent} agent={p.agent} model={p.model} className={p.working ? 'border-running/40' : undefined} />
            ))}
          </div>
          {state.kind === 'child' ? <ParentLink parent={kids?.parent ?? null} readonly={state.readonly} /> : null}
          <ChildrenStrip kids={children} />
          {item?.title ? (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              <R>{item.title}</R>
            </p>
          ) : null}
          {worktree ? <WorktreeBadges worktree={worktree} /> : null}
        </div>
        <StatusBadge kind={statusTone(state.hostState ?? state.status)}>{t(`v.${statusLabel(state)}`)}</StatusBadge>
        {!state.hosted && running ? <span className="text-xs text-muted-foreground">{t('v.acp_other_process')}</span> : null}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <LiveBadge state={live} />
          <RunButtons sessionId={id} runs={runs} onOpen={openRun} />
          <Button
            size="compact"
            variant={changesOpen ? 'secondary' : 'outline'}
            aria-pressed={changesOpen}
            title={v('chg_toggle_hint', { key: 'Alt+Shift+C' })}
            onClick={() => setChangesOpen(!changesOpen)}
            data-changes-toggle
          >
            <Icon n="gitcompare" />
            {v('chg_toggle', { n: changes.data?.files.length ?? 0 })}
          </Button>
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
            <Button size="compact" disabled={pending} title={t('v.acp_resume_hint')} onClick={() => run('resume')} data-acp-resume>
              <Icon n="play" />
              {t('v.acp_resume')}
            </Button>
          ) : null}
          {item?.worktree && !running ? <WorktreeActions sessionId={id} info={worktree} /> : null}
          {state.hosted && running ? (
            <Button size="compact" variant="destructive" disabled={pending} onClick={() => (liveKids > 0 ? setStopAllOpen(true) : run('stop'))} data-acp-stop>
              <Icon n="stop" />
              {t('v.acp_stop')}
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={v('acp_more')} data-session-menu />}>
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {item?.archivedAt ? (
                <DropdownMenuItem onClick={() => gone.restore([id])}>
                  <ArchiveRestoreIcon /> {v('acp_restore')}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => gone.archive([id])}>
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
            <div className="flex min-h-0 flex-1 flex-col">
              <ChatThread sessionId={id} turns={turns} live={running} />
            </div>
            {state.permissions.length > 0 || children.length > 0 ? (
              <div className="max-h-[40%] shrink-0 space-y-2 overflow-y-auto border-t px-4 py-2">
                {state.permissions.length > 0 ? (
                  <ul className="mx-auto w-full max-w-3xl space-y-2" aria-label={t('v.acp_approvals_aria')} aria-live="polite">
                    {state.permissions.map((card) => (
                      <PermissionCard
                        key={card.id}
                        card={card}
                        busy={answer.isPending}
                        onAnswer={(cardId, decision) => answer.mutate({ id: cardId, decision }, { onSuccess: report, onError: fail })}
                      />
                    ))}
                  </ul>
                ) : null}
                <ChildCards kids={children} onChanged={() => void queryClient.invalidateQueries({ queryKey: consoleKeys.children(id) })} />
              </div>
            ) : null}
            <RunDock
              sessionId={id}
              runs={runs}
              focus={runFocus}
              open={dockSaved === '1'}
              onOpenChange={(next) => saveDock(next ? '1' : '0')}
              onFill={fillComposer}
              canSend={mode === 'ready'}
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
                  .map((q) =>
                    q.waitingLabel ? t('v.acp_queue_note', { agent: q.label, other: q.waitingLabel }) : t('v.acp_queue_note_plain', { agent: q.label })
                  )
                  .join(' ')}
              </p>
            ) : null}
            <Composer
              value={text}
              onChange={setText}
              onSend={submit}
              onStop={() => run('cancel')}
              textarea={composer}
              state={mode}
              working={working && state.hosted}
              interactive={state.hosted && running}
              pending={pending}
              placeholder={placeholder}
              reason={reason}
              agents={agentRows(page.agents, page.offAgents, state.participants)}
              agent={agent}
              onAgent={(next) => {
                saveAgent(next);
                // Choosing an agent after typing `@name` removes the mention, so the picker is what decides.
                if (mention) setText(text.replace(/^\s*@[A-Za-z][\w-]*[:,]?\s*/, ''));
              }}
              mention={mention}
              models={member?.models ?? null}
              model={savedModel}
              fixedModel={member?.model ?? null}
              onModel={saveModel}
              readOnly={readOnly}
              onReadOnly={(on) => saveApproval(on ? '1' : '0')}
              contextPct={state.contextPct}
            />
          </div>
        </ResizablePanel>
        {changesOpen ? (
          <>
            <ResizableHandle withHandle />
            <ResizablePanel id="agent-changes" defaultSize={narrow ? '55%' : '44%'} minSize={narrow ? '25%' : '28%'} maxSize="75%">
              <ChangesPanel sessionId={id} changes={changes} signal={changesSignal} onClose={() => setChangesOpen(false)} />
            </ResizablePanel>
          </>
        ) : null}
      </ResizablePanelGroup>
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
                run('stop');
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
          onConfirm={(withChildren) => gone.remove([id], withChildren)}
        />
      ) : null}
      {gone.note ? (
        <p className="shrink-0 border-t px-4 py-2 text-xs text-destructive" role="alert">
          {gone.note}
        </p>
      ) : null}
      <SideChat
        key={id}
        parentId={id}
        parentTarget={item?.agent ?? ''}
        agents={page.agents}
        open={sideOpen}
        onOpenChange={setSideOpen}
        onInsert={insertIntoMain}
      />
    </>
  );
}
