'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { Button } from '@acc/ui/components/button';
import { Label } from '@acc/ui/components/label';
import { Textarea } from '@acc/ui/components/textarea';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { Segmented } from '@/components/common/segmented';
import { StatusBadge, type StatusKind } from '@/components/common/status-badge';
import { askNotificationPermissionOnce } from '@/components/layout/agent-approvals';
import { answerPermission, cancelAgentTurn, sendAgentPrompt, startAgentSession, stopAgentSession } from '@/features/console/server/actions';
import type { AgentsPageData, AcpSessionItem, SessionState } from '@/features/console/server/agents';

type Decision = 'allow_once' | 'allow_session' | 'reject';
type Card = SessionState['permissions'][number];

const POLL_MS = 1500;

const KIND_LABEL: Record<string, string> = {
  edit: 'Edit files',
  delete: 'Delete files',
  move: 'Move files',
  execute: 'Run a command',
  fetch: 'Network',
  read: 'Read',
  other: 'Action',
};

function statusKind(status: string): StatusKind {
  if (status === 'running' || status === 'waiting_permission') return 'running';
  if (status === 'error') return 'error';
  if (status === 'idle') return 'synced';
  return 'disabled';
}

function statusText(state: SessionState): string {
  if (state.hostState === 'waiting_permission') return 'Waiting for approval';
  if (state.hostState === 'running') return 'Working';
  if (state.hostState === 'idle') return 'Ready';
  if (state.hostState === 'starting') return 'Starting';
  if (state.status === 'ended') return 'Ended';
  if (state.status === 'error') return 'Error';
  return state.turnOpen ? 'Working' : 'Ready';
}

/** Polls /api/acp for the cards and host state of one session. The timeline itself streams over /api/live/stream. */
function useSessionState(id: string | null, initial: SessionState | null): SessionState | null {
  const [state, setState] = useState<SessionState | null>(initial);
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/acp?session=${encodeURIComponent(id)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { state: SessionState | null };
        if (!stopped && body.state) setState(body.state);
      } catch {
        // The dashboard may be restarting. The next poll tries again.
      }
    };
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [id]);
  return id && state?.id === id ? state : id ? initial : null;
}

function PermissionCard({ card, onAnswer, busy }: { card: Card; onAnswer: (id: string, decision: Decision) => void; busy: boolean }) {
  const kind = card.kind ?? 'other';
  if (card.status !== 'pending') {
    const text =
      card.status === 'cancelled'
        ? 'Cancelled'
        : card.status === 'rejected'
          ? 'Rejected'
          : card.decision === 'allow_session'
            ? 'Allowed for this session'
            : 'Allowed once';
    return (
      <li className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-xs text-muted-foreground" data-permission={card.status}>
        <Icon n={card.status === 'allowed' ? 'check' : 'minus'} />
        <span className="font-medium text-foreground">{text}</span>
        <span className="min-w-0 truncate">
          <R>{card.title}</R>
        </span>
        {card.decidedBy ? <span className="ml-auto">{card.decidedBy}</span> : null}
      </li>
    );
  }
  return (
    <li className="rounded-lg border border-primary/40 bg-primary/5 p-3" data-permission="pending" aria-label={`Approval needed: ${card.title}`}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge kind="drift">
          <Icon n="shield" />
          Approval needed
        </StatusBadge>
        <span className="text-xs text-muted-foreground">{KIND_LABEL[kind] ?? kind}</span>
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
          Allow once
        </Button>
        <Button
          size="compact"
          variant="secondary"
          disabled={busy}
          onClick={() => onAnswer(card.id, 'allow_session')}
          title="Allow this kind of action in this session, inside the project folder"
        >
          Always allow in this session
        </Button>
        <Button size="compact" variant="outline" disabled={busy} onClick={() => onAnswer(card.id, 'reject')}>
          Reject
        </Button>
      </div>
    </li>
  );
}

function NewSession({ data }: { data: AgentsPageData }) {
  const router = useRouter();
  const startable = data.agents.filter((a) => !a.problem);
  const [agent, setAgent] = useState(startable[0]?.id ?? data.agents[0]?.id ?? '');
  const [workspace, setWorkspace] = useState(data.workspaces[0]?.id ?? '');
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const chosen = data.agents.find((a) => a.id === agent);
  return (
    <section className="card p-4" aria-labelledby="h-new">
      <h2 id="h-new" className="text-[15px] font-semibold">
        New session
      </h2>
      <div className="mt-3 space-y-3">
        <div>
          <Label htmlFor="acp-ws" className="lbl mb-1.5 block">
            Workspace
          </Label>
          <FormSelect
            id="acp-ws"
            value={workspace}
            triggerClassName="w-full"
            onValueChange={setWorkspace}
            options={data.workspaces.map((w) => ({ value: w.id, label: <R kind="repo">{w.id}</R> }))}
          />
        </div>
        <div>
          <p className="lbl mb-1.5" id="acp-agent-l">
            Agent
          </p>
          <Segmented
            value={agent}
            onValueChange={setAgent}
            aria-labelledby="acp-agent-l"
            className="flex w-full"
            options={data.agents.map((a) => ({ value: a.id, label: a.label, disabled: Boolean(a.problem) }))}
          />
          {chosen?.problem ? <p className="mt-1.5 text-xs text-destructive">{chosen.problem}</p> : null}
        </div>
        <div>
          <Label htmlFor="acp-first" className="lbl mb-1.5 block">
            First prompt (optional)
          </Label>
          <Textarea id="acp-first" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} className="p-2.5 text-[13px]" />
        </div>
        {error ? (
          <p className="text-xs whitespace-pre-wrap text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          disabled={pending || !workspace || !agent || Boolean(chosen?.problem)}
          onClick={() => {
            setError('');
            askNotificationPermissionOnce();
            start(async () => {
              const result = await startAgentSession({ agent, workspaceId: workspace, ...(prompt.trim() ? { prompt: prompt.trim() } : {}) });
              if (result.ok && result.sessionId) router.push(`/console?session=${encodeURIComponent(result.sessionId)}`);
              else setError(result.message);
            });
          }}
        >
          <Icon n="play" />
          {pending ? 'Starting…' : 'Start session'}
        </Button>
      </div>
    </section>
  );
}

function SessionList({ sessions, selected }: { sessions: AcpSessionItem[]; selected: string | null }) {
  if (sessions.length === 0) return <p className="px-1 text-xs text-muted-foreground">No agent sessions yet.</p>;
  return (
    <ul className="space-y-1" aria-label="Agent sessions">
      {sessions.map((s) => (
        <li key={s.id}>
          <Link
            href={`/console?session=${encodeURIComponent(s.id)}`}
            aria-current={s.id === selected ? 'page' : undefined}
            className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs hover:bg-accent aria-[current=page]:border-primary/50 aria-[current=page]:bg-accent"
          >
            <span
              className={`inline-block size-2 shrink-0 rounded-full ${s.status === 'running' ? 'pulse bg-running' : s.status === 'error' ? 'bg-error' : s.status === 'ended' ? 'border border-muted-foreground/50' : 'bg-synced'}`}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate">{s.title ?? s.id}</span>
            <span className="shrink-0 text-muted-foreground">{s.agent}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The Agents page: start a session with Kiro or Cursor, chat, answer approval cards, stop. The step list under the header is the
 * Sessions timeline of the same session (passed in as `children`, streamed live by its own component).
 */
export function AgentsView({ data, selected, children }: { data: AgentsPageData; selected: string | null; children: ReactNode }) {
  const router = useRouter();
  const state = useSessionState(selected, data.state);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const composer = useRef<HTMLTextAreaElement>(null);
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

  const send = () => {
    const value = text.trim();
    if (!value || !selected || !canChat) return;
    askNotificationPermissionOnce();
    run(
      () => sendAgentPrompt({ sessionId: selected, text: value }),
      () => setText('')
    );
  };

  const waiting = state?.permissions.filter((card) => card.status === 'pending') ?? [];

  return (
    <div data-page="agents" className="mx-auto max-w-[1440px] space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Agents</h1>
        <p className="text-[13px] text-muted-foreground">
          Chat with Kiro or Cursor in a workspace, watch each step as it happens and approve risky actions. Sessions go on when you close this tab, and are
          recorded in{' '}
          <Link href="/sessions" className="text-primary hover:underline">
            Sessions
          </Link>
          .
        </p>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4 lg:sticky lg:top-0">
          <NewSession data={data} />
          <section aria-labelledby="h-list" className="space-y-2">
            <h2 id="h-list" className="lbl">
              Sessions
            </h2>
            <SessionList sessions={data.sessions} selected={selected} />
          </section>
        </div>
        <div className="min-w-0 space-y-3">
          {!selected ? (
            <div className="card p-6 text-[13px] text-muted-foreground">Start a session on the left, or open one from the list.</div>
          ) : !state ? (
            <div className="card p-6 text-[13px] text-muted-foreground">That session does not exist or is not an agent session.</div>
          ) : (
            <>
              <div className="card flex flex-wrap items-center gap-3 px-4 py-3" data-acp-state={state.hostState ?? state.status}>
                <StatusBadge kind={statusKind(state.hostState ?? state.status)}>{statusText(state)}</StatusBadge>
                {!state.hosted && live ? (
                  <span className="text-xs text-muted-foreground">Runs in `acc run` in another process: you can approve here, but not chat or stop it.</span>
                ) : null}
                <div className="ml-auto flex items-center gap-2">
                  {state.hosted && working ? (
                    <Button size="compact" variant="secondary" disabled={pending} onClick={() => run(() => cancelAgentTurn(selected))}>
                      Cancel turn
                    </Button>
                  ) : null}
                  {state.hosted && live ? (
                    <Button size="compact" variant="destructive" disabled={pending} onClick={() => run(() => stopAgentSession(selected))}>
                      <Icon n="stop" />
                      Stop
                    </Button>
                  ) : null}
                </div>
              </div>
              {state.permissions.length > 0 ? (
                <ul className="space-y-2" aria-label="Approvals" aria-live="polite">
                  {state.permissions.map((card) => (
                    <PermissionCard key={card.id} card={card} busy={pending} onAnswer={(id, decision) => run(() => answerPermission(id, decision))} />
                  ))}
                </ul>
              ) : null}
              {children}
              {note ? (
                <p className="text-xs text-destructive" role="alert">
                  {note}
                </p>
              ) : null}
              <div className="sticky bottom-0 -mx-1 border-t bg-background/95 px-1 py-3 backdrop-blur">
                <Label htmlFor="acp-chat" className="sr-only">
                  Message to the agent
                </Label>
                <div className="flex items-end gap-2">
                  <Textarea
                    id="acp-chat"
                    ref={composer}
                    rows={2}
                    value={text}
                    disabled={!canChat}
                    placeholder={
                      canChat
                        ? 'Message the agent. ⌘ Enter to send.'
                        : waiting.length > 0
                          ? 'Waiting for your approval above…'
                          : working
                            ? 'The agent is working…'
                            : 'This session is not accepting messages.'
                    }
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        send();
                      }
                    }}
                    className="p-2.5 text-[13px]"
                  />
                  <Button disabled={!canChat || pending || !text.trim()} onClick={send}>
                    Send
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
