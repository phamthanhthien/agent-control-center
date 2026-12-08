'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState, useTransition, type ReactNode } from 'react';
import { Button } from '@acc/ui/components/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@acc/ui/components/collapsible';
import { Label } from '@acc/ui/components/label';
import { Textarea } from '@acc/ui/components/textarea';
import { Card } from '@acc/ui/components/card';
import { Icon } from '@/components/common/icon';
import { Segmented } from '@/components/common/segmented';
import { StatusBadge } from '@/components/common/status-badge';
import { askNotificationPermissionOnce } from '@/components/layout/agent-approvals';
import { PermissionCard, statusKey, statusKind, useSessionState } from '@/features/console/components/agents-view';
import { answerPermission, cancelAgentTurn, resumeAgentSession, sendAgentPrompt, startAgentSession, stopAgentSession } from '@/features/console/server/actions';
import type { AgentsPageData } from '@/features/console/server/agents';
import { useV } from '@/lib/i18n/use-i18n';

const DEFAULT_ASK = 'Tell me where this spec stands and what the next step is.';

/**
 * The chat beside a spec's flow. It uses the same actions as the Agents page (start, send, cancel, approvals, stop). The first
 * prompt is the spec context plus the reader's text, and the context is shown before it is sent, so the reader sees what the
 * agent is told. `children` is the Sessions timeline of the selected session.
 */
export function SpecChat({
  data,
  workspaceId,
  context,
  defaultAgent,
  selected,
  basePath,
  children,
}: {
  data: AgentsPageData;
  workspaceId: string;
  context: string;
  defaultAgent: string | null;
  selected: string | null;
  basePath: string;
  children: ReactNode;
}) {
  const v = useV();
  const router = useRouter();
  const state = useSessionState(selected, data.state);
  const startable = data.agents.filter((agent) => !agent.problem);
  const initial = defaultAgent && startable.some((agent) => agent.id === defaultAgent) ? defaultAgent : (startable[0]?.id ?? data.agents[0]?.id ?? '');
  const [agent, setAgent] = useState(initial);
  const [first, setFirst] = useState('');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const chosen = data.agents.find((item) => item.id === agent);
  const live = state ? state.status !== 'ended' && state.hostState !== 'stopped' && state.hostState !== 'error' : false;
  const working = state?.hostState === 'running' || state?.hostState === 'waiting_permission' || (state?.hostState === null && state?.turnOpen === true);
  const canChat = Boolean(state?.hosted && live && !working);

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

  if (!data.enabled) {
    return (
      <Card size="flat" className="space-y-2 p-4" data-spec-chat="off">
        <h2 className="text-[15px] font-semibold">Chat with an agent</h2>
        <p className="text-[13px] text-muted-foreground">
          The chat runs agents over ACP, which is off. Turn on <span className="mono">experimental.acp</span> in{' '}
          <Link href="/settings/display" className="text-primary hover:underline">
            Settings › Display
          </Link>
          , or run <span className="mono">acc experimental acp on</span>, then reload this page.
        </p>
      </Card>
    );
  }

  const begin = () => {
    askNotificationPermissionOnce();
    setNote('');
    start(async () => {
      const prompt = `${context}\n\n${first.trim() || DEFAULT_ASK}`;
      const result = await startAgentSession({ agent, workspaceId, prompt });
      if (result.ok && result.sessionId) router.push(`${basePath}?session=${encodeURIComponent(result.sessionId)}`);
      else setNote(result.message);
    });
  };

  if (!selected) {
    return (
      <Card size="flat" className="space-y-4 p-4" data-spec-chat="start">
        <div>
          <h2 className="text-[15px] font-semibold">Chat with an agent</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Starts a session in this workspace. The agent gets the context below first, then your message.
          </p>
        </div>
        <div>
          <p className="lbl mb-1.5" id="spec-agent-l">
            {v('acp_agent')}
          </p>
          <Segmented
            value={agent}
            onValueChange={setAgent}
            aria-labelledby="spec-agent-l"
            className="flex w-full flex-wrap"
            options={data.agents.map((item) => ({
              value: item.id,
              label: item.untested ? `${item.label} (${v('acp_untested')})` : item.label,
              disabled: Boolean(item.problem),
            }))}
          />
          {chosen?.problem ? <p className="mt-1.5 text-xs text-destructive">{chosen.problem}</p> : null}
        </div>
        <Collapsible className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
          <CollapsibleTrigger className="group/ctx flex w-full cursor-pointer items-center gap-1.5 text-left font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Icon n="chev" className="size-3 transition-transform group-data-panel-open/ctx:rotate-90" />
            What the agent is told first
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="mono mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-muted-foreground">{context}</pre>
          </CollapsibleContent>
        </Collapsible>
        <div>
          <Label htmlFor="spec-first" className="lbl mb-1.5 block">
            Your message
          </Label>
          <Textarea
            id="spec-first"
            rows={3}
            value={first}
            placeholder={DEFAULT_ASK}
            onChange={(event) => setFirst(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !pending && agent && !chosen?.problem) {
                event.preventDefault();
                begin();
              }
            }}
            className="p-2.5 text-[13px]"
          />
        </div>
        {note ? (
          <p className="text-xs whitespace-pre-wrap text-destructive" role="alert">
            {note}
          </p>
        ) : null}
        <Button disabled={pending || !agent || Boolean(chosen?.problem)} onClick={begin}>
          <Icon n="play" />
          {pending ? v('acp_starting') : v('acp_start')}
        </Button>
      </Card>
    );
  }

  const waiting = state?.permissions.filter((card) => card.status === 'pending') ?? [];
  const send = () => {
    const value = text.trim();
    if (!value || !canChat) return;
    askNotificationPermissionOnce();
    run(
      () => sendAgentPrompt({ sessionId: selected, text: value }),
      () => setText('')
    );
  };
  return (
    <Card size="flat" className="flex max-h-[calc(100vh-6rem)] min-h-[60vh] flex-col overflow-hidden" data-spec-chat="session">
      {!state ? (
        <div className="space-y-2 p-4">
          <p className="text-[13px] text-muted-foreground">{v('acp_missing')}</p>
          <Button variant="secondary" size="compact" render={<Link href={basePath} />} nativeButton={false}>
            New chat
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5" data-acp-state={state.hostState ?? state.status}>
            <p className="text-[13px] font-semibold">Chat with an agent</p>
            <StatusBadge kind={statusKind(state.hostState ?? state.status)}>{v(statusKey(state))}</StatusBadge>
            {!state.hosted && live ? <span className="text-xs text-muted-foreground">{v('acp_other_process')}</span> : null}
            <div className="ml-auto flex items-center gap-2">
              <Button size="compact" variant="secondary" render={<Link href={basePath} />} nativeButton={false}>
                New chat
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
              {state.hosted && live ? (
                <Button size="compact" variant="destructive" disabled={pending} onClick={() => run(() => stopAgentSession(selected))}>
                  <Icon n="stop" />
                  {v('acp_stop')}
                </Button>
              ) : null}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <div className="space-y-3">
              {state.permissions.length > 0 ? (
                <ul className="space-y-2" aria-label={v('acp_approvals_aria')} aria-live="polite">
                  {state.permissions.map((card) => (
                    <PermissionCard key={card.id} card={card} busy={pending} onAnswer={(id, decision) => run(() => answerPermission(id, decision))} />
                  ))}
                </ul>
              ) : null}
              {children}
            </div>
          </div>
          <div className="shrink-0 border-t bg-background px-4 py-3">
            {note ? (
              <p className="mb-2 text-xs text-destructive" role="alert">
                {note}
              </p>
            ) : null}
            <Label htmlFor="spec-chat-text" className="sr-only">
              {v('acp_message_aria')}
            </Label>
            <div className="flex items-end gap-2">
              <Textarea
                id="spec-chat-text"
                rows={2}
                value={text}
                disabled={!canChat}
                placeholder={v(canChat ? 'acp_ph_ready' : waiting.length > 0 ? 'acp_ph_waiting' : working ? 'acp_ph_working' : 'acp_ph_off')}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    send();
                  }
                }}
                className="p-2.5 text-[13px]"
              />
              <Button disabled={!canChat || pending || !text.trim()} onClick={send}>
                {v('acp_send')}
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
