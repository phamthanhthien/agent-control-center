import { getRouteApi } from '@tanstack/react-router';
import { CodeCopy } from '@/components/common/CodeCopy';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Card } from '@/components/ui/card';
import { SectionMotion } from '@/components/common/SectionMotion';
import { useI18n } from '@/hooks/useI18n';
import { useAcpPageQuery } from '@/services/queries/acp/useAcpPageQuery';
import { useAcpApprovals } from '@/hooks/useAcpApprovals';
import { useAnswerPermissionMutation } from '@/services/mutations/acp/useAnswerPermissionMutation';
import { PermissionCard } from '../components/PermissionCard';
import { SessionsList } from '../components/SessionsList';
import { SessionView } from '../components/SessionView';
import { StartPanel } from '../components/StartPanel';
import { useAcpSession } from '../hooks/useAcpSession';

const route = getRouteApi('/console');

/**
 * Agents (apps/web `/console`): the sessions column on the left, and either the new-session form or the open session (chat,
 * approval cards, composer). The agent processes run in the local ACC server; the page talks to it only.
 */
export function AgentsPage() {
  const { t } = useI18n();
  const search = route.useSearch();
  const selected = search.session ?? null;
  const page = useAcpPageQuery();
  const approvals = useAcpApprovals(page.data?.enabled === true);
  const answer = useAnswerPermissionMutation(selected ?? 'gateway');
  const session = useAcpSession(page.data?.enabled ? selected : null);

  if (page.isPending) return <PageSkeleton cards={0} rows={8} />;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => void page.refetch()} />;
  const data = page.data;
  if (!data.enabled) {
    return (
      <SectionMotion>
        <Card size="flat" render={<section data-page="agents" role="status" />} className="mx-auto max-w-xl px-6 py-10 text-center">
          <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted">
            <Icon n="bot" />
          </span>
          <h2 className="mt-3 text-[15px] font-semibold">{t('d.acp.off')}</h2>
          <p className="mx-auto mt-1 max-w-md text-[13px] text-muted-foreground">{t('d.acp.off_h')}</p>
          <CodeCopy cmd="acc experimental acp on" className="mx-auto mt-4 max-w-sm py-2 text-left" />
        </Card>
      </SectionMotion>
    );
  }
  const item = data.sessions.find((s) => s.id === selected) ?? null;
  const state = session.state.data;
  const pending = approvals?.items.flatMap((item) => (item.gateway && !state?.permissions.some((card) => card.id === item.id) ? [item.gateway] : [])) ?? [];
  return (
    // Flush with the shell, like apps/web: the sessions column on the left, the page next to it.
    <div data-page="agents" className="-m-6 flex h-[calc(100svh-3.25rem)] min-h-[480px] flex-col lg:flex-row">
      <SessionsList sessions={data.sessions} selected={selected} archived={search.archived === 1} nowMs={Date.now()} />
      <SectionMotion index={1} className="flex min-h-0 min-w-0 flex-1 flex-col p-4 lg:p-6">
        <Card size="flat" render={<section aria-label={t('v.acp_back_aria')} />} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {pending.length > 0 && (
            <ul className="max-h-[40vh] shrink-0 space-y-2 overflow-y-auto p-3">
              {pending.map((card) => (
                <PermissionCard key={card.id} card={card} busy={answer.isPending} onAnswer={(id, decision) => answer.mutate({ id, decision })} />
              ))}
              {answer.isError && <li role="alert">{answer.error.message}</li>}
              {answer.data && !answer.data.ok && <li role="alert">{answer.data.message}</li>}
            </ul>
          )}
          {!selected ? (
            <StartPanel data={data} />
          ) : session.state.isPending ? (
            <p className="p-6 text-[13px] text-muted-foreground">{t('v.acp_repo_loading')}</p>
          ) : !state ? (
            <p className="p-6 text-[13px] text-muted-foreground">{t('v.acp_missing')}</p>
          ) : (
            <SessionView key={selected} id={selected} page={data} item={item} state={state} turns={session.turns} live={session.live} />
          )}
        </Card>
      </SectionMotion>
    </div>
  );
}
