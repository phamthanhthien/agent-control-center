import { Link } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { useMemorySettingsQuery } from '@/services/queries/memory/useMemorySettingsQuery';
import { usagePercent } from '../lib/memory-format';

function Usage({ label, used, limit }: { label: string; used: number; limit: number }) {
  const percent = usagePercent(used, limit);
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span>{label}</span>
        <span className="mono text-muted-foreground">
          {used} / {limit}
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className={percent >= 100 ? 'h-full bg-error' : percent >= 80 ? 'h-full bg-drift' : 'h-full bg-primary'} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** Memory settings: the global extraction switches, today's LLM calls against the limits, each repo, and the last runs. Read only here. */
export function MemorySettingsPage() {
  const { t } = useI18n();
  const query = useMemorySettingsQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={6} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data;
  const on = (value: boolean) => <StatusBadge kind={value ? 'synced' : 'disabled'}>{value ? t('d.mem.set.on') : t('d.mem.set.off')}</StatusBadge>;
  return (
    <div data-page="memory-settings" className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        size="md"
        title={t('d.mem.set.title')}
        sub={t('d.mem.set.sub')}
        actions={
          <Button variant="secondary" render={<Link to="/memory" />} nativeButton={false}>
            <Icon n="db" />
            {t('d.mem.title')}
          </Button>
        }
      />

      <Card size="flat" render={<section aria-labelledby="mem-set-global" />} className="space-y-3 px-4 py-4 text-[13px]">
        <h2 id="mem-set-global" className="text-[15px] font-semibold">
          {t('d.mem.set.global')}
        </h2>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className="flex items-center gap-2">
            {t('d.mem.set.extract')} {on(data.global.enabled)}
          </span>
          <span className="flex items-center gap-2">
            {t('d.mem.set.confirmed')} {on(data.global.confirmedOnly)}
          </span>
          <span className="flex items-center gap-2">
            {t('d.mem.set.auto_review')} <Badge variant="tag">{data.global.autoReview}</Badge>
          </span>
          <span className="flex items-center gap-2">{t('d.mem.set.provider', { name: data.global.llmProvider ?? t('d.mem.set.provider_auto') })}</span>
        </div>
        {data.waiting > 0 ? (
          <p className="text-muted-foreground">
            {t('d.mem.set.waiting', { n: data.waiting })}{' '}
            <Link className="underline" to="/memory" search={{ tab: 'review' }}>
              {t('d.mem.tab.review')}
            </Link>
          </p>
        ) : null}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card size="flat" render={<section aria-labelledby="mem-set-llm" />} className="space-y-3 px-4 py-4">
          <h2 id="mem-set-llm" className="text-[15px] font-semibold">
            {t('d.mem.set.llm')}
          </h2>
          {data.usage.map((row) => (
            <Usage key={row.provider} label={row.provider} used={row.used} limit={row.limit} />
          ))}
        </Card>
        <Card size="flat" render={<section aria-labelledby="mem-set-review" />} className="space-y-3 px-4 py-4">
          <h2 id="mem-set-review" className="text-[15px] font-semibold">
            {t('d.mem.set.review')}
          </h2>
          {data.reviewUsage.map((row) => (
            <Usage key={row.provider} label={row.provider} used={row.used} limit={row.limit} />
          ))}
        </Card>
      </div>

      <Card size="flat" render={<section aria-labelledby="mem-set-repos" />} className="overflow-hidden">
        <h2 id="mem-set-repos" className="border-b px-4 py-3 text-[15px] font-semibold">
          {t('d.mem.set.repos')}
        </h2>
        {data.repos.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('d.mem.set.repos_none')}</p>
        ) : (
          <ul className="divide-y">
            {data.repos.map((repo) => (
              <li key={repo.workspaceId} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
                <Link className="mono min-w-0 flex-1 hover:underline" to="/memory/repos/$id" params={{ id: repo.workspaceId }}>
                  <R kind="repo">{repo.workspaceId}</R>
                </Link>
                {on(repo.enabled)}
                <Badge variant={repo.inject ? 'primary' : 'tag'}>{repo.inject ? t('d.mem.set.inject_on') : t('d.mem.set.inject_off')}</Badge>
                <Badge variant="tag">{repo.llmProvider ?? t('d.mem.set.provider_auto')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card size="flat" render={<section aria-labelledby="mem-set-runs" />} className="overflow-hidden">
        <h2 id="mem-set-runs" className="border-b px-4 py-3 text-[15px] font-semibold">
          {t('d.mem.set.runs')}
        </h2>
        {data.runs.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('d.mem.set.runs_none')}</p>
        ) : (
          <ul className="divide-y">
            {data.runs.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs">
                <Badge variant="tag">{run.method}</Badge>
                <StatusBadge kind={run.status === 'ok' || run.status === 'done' ? 'synced' : run.status === 'error' ? 'error' : 'disabled'}>
                  {run.status}
                </StatusBadge>
                <span className="mono text-muted-foreground">{run.sessionId.slice(0, 8)}</span>
                {run.items !== null ? <span>{t('d.mem.set.items', { n: run.items })}</span> : null}
                {run.error ? <span className="min-w-0 truncate text-error">{run.error}</span> : null}
                <span className="ml-auto text-muted-foreground">
                  <Ago iso={run.createdAt} nowMs={data.nowMs} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
