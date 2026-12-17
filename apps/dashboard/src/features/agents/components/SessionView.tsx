import { useRef, useState } from 'react';
import type { AcpActionResult, AcpPage, AcpSessionItem, AcpSessionState } from '@acc/server-client/browser';
import { Icon } from '@/components/common/Icon';
import { LiveBadge, type LiveState } from '@/components/common/LiveBadge';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { useLocalSetting } from '@/hooks/useLocalSetting';
import { useAnswerPermissionMutation } from '@/services/mutations/acp/useAnswerPermissionMutation';
import { useSendPromptMutation } from '@/services/mutations/acp/useSendPromptMutation';
import { useSessionActionMutation } from '@/services/mutations/acp/useSessionActionMutation';
import { chooseAgent, composerState, leadingMention } from '../lib/agent-pick';
import { agentRows } from '../lib/agent-rows';
import { isLive, isWorking, statusLabel, statusTone } from '../lib/session-status';
import { isGlobal } from '../lib/start-target';
import type { ThreadTurn } from '../lib/thread';
import { AgentBadge } from './AgentBadge';
import { ChatThread } from './ChatThread';
import { Composer } from './Composer';
import { PermissionCard } from './PermissionCard';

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
  // An unsent message is kept per session (apps/web's key), so switching sessions or reloading does not lose it.
  const [text, setText] = useLocalSetting(`acc.draft.${id}`, '');
  const [note, setNote] = useState('');
  const composer = useRef<HTMLTextAreaElement>(null);
  const send = useSendPromptMutation();
  const action = useSessionActionMutation();
  const answer = useAnswerPermissionMutation(id);
  const pending = send.isPending || action.isPending;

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
            {item?.branch ? <span className="mono font-normal text-muted-foreground"> · {item.branch}</span> : null}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1" data-participants>
            {state.participants.map((p) => (
              <AgentBadge key={p.agent} agent={p.agent} model={p.model} className={p.working ? 'border-running/40' : undefined} />
            ))}
          </div>
          {item?.title ? (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              <R>{item.title}</R>
            </p>
          ) : null}
        </div>
        <StatusBadge kind={statusTone(state.hostState ?? state.status)}>{t(`v.${statusLabel(state)}`)}</StatusBadge>
        {!state.hosted && running ? <span className="text-xs text-muted-foreground">{t('v.acp_other_process')}</span> : null}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <LiveBadge state={live} />
          {state.resumable ? (
            <Button size="compact" disabled={pending} title={t('v.acp_resume_hint')} onClick={() => run('resume')} data-acp-resume>
              <Icon n="play" />
              {t('v.acp_resume')}
            </Button>
          ) : null}
          {state.hosted && running ? (
            <Button size="compact" variant="destructive" disabled={pending} onClick={() => run('stop')} data-acp-stop>
              <Icon n="stop" />
              {t('v.acp_stop')}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <ChatThread turns={turns} live={running} />
      </div>
      {state.permissions.length > 0 ? (
        <div className="max-h-[40%] shrink-0 overflow-y-auto border-t px-4 py-2">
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
        </div>
      ) : null}
      {note ? (
        <p className="shrink-0 border-t px-4 pt-2 text-xs text-destructive" role="alert">
          {note}
        </p>
      ) : null}
      {state.queue.length > 0 ? (
        <p className="flex shrink-0 items-center gap-1.5 border-t px-4 pt-2 text-xs text-muted-foreground" role="status" data-acp-queue>
          <Icon n="clock" />
          {state.queue
            .map((q) => (q.waitingLabel ? t('v.acp_queue_note', { agent: q.label, other: q.waitingLabel }) : t('v.acp_queue_note_plain', { agent: q.label })))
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
    </>
  );
}
