import { useState } from 'react';
import type { AcpPage } from '@acc/server-client/browser';
import { SessionView } from '@/features/agents/components/SessionView';
import { useAcpSession } from '@/features/agents/hooks/useAcpSession';
import { AppLink as Link } from '@/components/common/AppLink';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { Segmented } from '@/components/common/Segmented';
import { askNotificationPermissionOnce } from '@/components/layout/AgentApprovals';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/hooks/useI18n';
import { useAppRouter } from '@/hooks/useAppRouter';
import { firstPrompt, initialChatAgent } from '../lib/spec-chat';
import { useStartSessionMutation } from '@/services/mutations/acp/useStartSessionMutation';
import { useAcpPageQuery } from '@/services/queries/acp/useAcpPageQuery';

/**
 * The chat beside a spec's flow (apps/web `SpecChat`). It uses the same agents and session view as the Agents page. The first
 * prompt is the spec context plus the reader's text, and the context is shown before it is sent, so the reader sees what the
 * agent is told. With `?session=` it shows that session; without it, the start form.
 */
export function SpecChat({
  workspaceId,
  context,
  defaultAgent,
  selected,
  basePath,
}: {
  workspaceId: string;
  context: string;
  defaultAgent: string | null;
  selected: string | null;
  /** The spec's own path: a new chat goes back to it, a started session adds `?session=`. */
  basePath: string;
}) {
  const { t, rich } = useI18n();
  const page = useAcpPageQuery();
  if (page.isPending) return <ChatShell mode="loading">{<p className="p-4 text-[13px] text-muted-foreground">{t('v.acp_repo_loading')}</p>}</ChatShell>;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => void page.refetch()} />;
  const data = page.data;
  if (!data.enabled) {
    return (
      <Card size="flat" className="space-y-2 p-4" data-spec-chat="off">
        <h2 className="text-[15px] font-semibold">{t('d.sc.title')}</h2>
        <p className="text-[13px] text-muted-foreground">
          {rich('d.sc.off', {
            flag: <span className="mono">experimental.acp</span>,
            cmd: <span className="mono">acc experimental acp on</span>,
            settings: (
              <Link href="/settings/display" className="text-primary hover:underline">
                {t('d.sc.settings_display')}
              </Link>
            ),
          })}
        </p>
      </Card>
    );
  }
  if (!selected) return <StartForm data={data} workspaceId={workspaceId} context={context} defaultAgent={defaultAgent} basePath={basePath} />;
  return <ChatSession data={data} selected={selected} basePath={basePath} />;
}

function ChatShell({ mode, children }: { mode: string; children: React.ReactNode }) {
  return (
    <Card size="flat" className="flex max-h-[calc(100vh-6rem)] min-h-[60vh] flex-col overflow-hidden" data-spec-chat={mode}>
      {children}
    </Card>
  );
}

function StartForm({
  data,
  workspaceId,
  context,
  defaultAgent,
  basePath,
}: {
  data: AcpPage;
  workspaceId: string;
  context: string;
  defaultAgent: string | null;
  basePath: string;
}) {
  const { t } = useI18n();
  const router = useAppRouter();
  const start = useStartSessionMutation();
  const [agent, setAgent] = useState(() => initialChatAgent(data.agents, defaultAgent));
  const [first, setFirst] = useState('');
  const [note, setNote] = useState('');
  const chosen = data.agents.find((item) => item.id === agent);
  const ready = Boolean(agent) && !chosen?.problem && !start.isPending;
  const begin = () => {
    if (!ready) return;
    askNotificationPermissionOnce();
    setNote('');
    start.mutate(
      { agent, workspaceId, prompt: firstPrompt(context, first, t('d.sc.default_ask')) },
      {
        onSuccess: (result) => {
          if (result.ok && result.sessionId) router.push(`${basePath}?session=${encodeURIComponent(result.sessionId)}`);
          else setNote(result.message);
        },
        onError: (error) => setNote(error instanceof Error ? error.message : t('d.err.title')),
      }
    );
  };
  return (
    <Card size="flat" className="space-y-4 p-4" data-spec-chat="start">
      <div>
        <h2 className="text-[15px] font-semibold">{t('d.sc.title')}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t('d.sc.start_h')}</p>
      </div>
      <div>
        <p className="lbl mb-1.5" id="spec-agent-l">
          {t('v.acp_agent')}
        </p>
        <Segmented
          value={agent}
          onValueChange={setAgent}
          aria-labelledby="spec-agent-l"
          className="flex w-full flex-wrap"
          options={data.agents.map((item) => ({
            value: item.id,
            label: item.untested ? `${item.label} (${t('v.acp_untested')})` : item.label,
            disabled: Boolean(item.problem),
          }))}
        />
        {chosen?.problem ? <p className="mt-1.5 text-xs text-destructive">{chosen.problem}</p> : null}
      </div>
      <Collapsible className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
        <CollapsibleTrigger className="group/ctx flex w-full cursor-pointer items-center gap-1.5 text-left font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <Icon n="chev" className="size-3 transition-transform group-data-panel-open/ctx:rotate-90" />
          {t('d.sc.ctx_title')}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre className="mono mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-muted-foreground">{context}</pre>
        </CollapsibleContent>
      </Collapsible>
      <div>
        <Label htmlFor="spec-first" className="lbl mb-1.5 block">
          {t('d.sc.msg_label')}
        </Label>
        <Textarea
          id="spec-first"
          rows={3}
          value={first}
          placeholder={t('d.sc.default_ask')}
          onChange={(event) => setFirst(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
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
      <Button disabled={!ready} onClick={begin}>
        <Icon n="play" />
        {start.isPending ? t('v.acp_starting') : t('v.acp_start')}
      </Button>
    </Card>
  );
}

/** The open session: the Agents page's own session view (header, thread, approval cards, message box) under a "New chat" bar. */
function ChatSession({ data, selected, basePath }: { data: AcpPage; selected: string; basePath: string }) {
  const { t } = useI18n();
  const session = useAcpSession(selected);
  const state = session.state.data;
  const item = data.sessions.find((s) => s.id === selected) ?? null;
  return (
    <ChatShell mode="session">
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2">
        <p className="text-[13px] font-semibold">{t('d.sc.title')}</p>
        <Button size="compact" variant="secondary" className="ml-auto" render={<Link href={basePath} />} nativeButton={false}>
          {t('d.sc.new_chat')}
        </Button>
      </div>
      {session.state.isPending ? (
        <p className="p-4 text-[13px] text-muted-foreground">{t('v.acp_repo_loading')}</p>
      ) : !state ? (
        <div className="space-y-2 p-4">
          <p className="text-[13px] text-muted-foreground">{t('v.acp_missing')}</p>
          <Button variant="secondary" size="compact" render={<Link href={basePath} />} nativeButton={false}>
            {t('d.sc.new_chat')}
          </Button>
        </div>
      ) : (
        <SessionView key={selected} id={selected} page={data} item={item} state={state} turns={session.turns} live={session.live} />
      )}
    </ChatShell>
  );
}
