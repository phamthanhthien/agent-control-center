import type { ReactNode } from 'react';
import { Link, getRouteApi } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useMemoryItemQuery } from '@/services/queries/memory/useMemoryItemQuery';
import { MemoryFlags, MemoryStatusChip, MemoryTypeChip } from '../components/MemoryChips';
import { MemorySources } from '../components/MemorySources';
import { MemoryUsageCard } from '../components/MemoryUsageCard';
import { MemoryVersions } from '../components/MemoryVersions';
import { shortMemoryId } from '../lib/memory-format';

const route = getRouteApi('/memory/$id');

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card size="flat" render={<section aria-labelledby={id} />} className="overflow-hidden">
      <h2 id={id} className="border-b px-4 py-3 text-[15px] font-semibold">
        {title}
      </h2>
      {children}
    </Card>
  );
}

/** One memory: its text and state, versions with diffs, sources, usage, entities and related memories. */
export function MemoryItemPage() {
  const { t } = useI18n();
  const { id } = route.useParams();
  const query = useMemoryItemQuery(id);
  if (query.isPending) return <PageSkeleton cards={0} rows={6} />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <Card size="flat" render={<section role="status" />} className="mx-auto max-w-xl px-6 py-10 text-center">
          <h1 className="text-[15px] font-semibold">{t('d.mem.notfound')}</h1>
          <p className="mono mt-1 text-xs text-muted-foreground">{id}</p>
          <Button variant="secondary" className="mt-4" render={<Link to="/memory" />} nativeButton={false}>
            {t('d.mem.back')}
          </Button>
        </Card>
      );
    }
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  const detail = query.data;
  const { memory } = detail;
  return (
    <div data-page="memory-item" className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        size="md"
        title={<span className="block max-w-[70ch] text-balance">{memory.text}</span>}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <MemoryTypeChip type={memory.type} />
            <MemoryStatusChip status={memory.status} />
            <MemoryFlags row={memory} />
            <span className="mono text-xs">{shortMemoryId(memory.id)}</span>
          </span>
        }
        actions={
          <Button variant="secondary" render={<Link to="/memory" />} nativeButton={false}>
            <Icon n="arrow" className="rotate-180" />
            {t('d.mem.back')}
          </Button>
        }
      />

      <Card
        size="flat"
        render={<section aria-label={t('d.mem.detail.facts')} />}
        className="grid gap-x-6 gap-y-3 px-4 py-4 text-[13px] sm:grid-cols-2 lg:grid-cols-4"
      >
        <Fact label={t('d.mem.c.repo')}>
          {memory.scope === 'global' || !memory.originWorkspace ? (
            t('d.mem.scope.global')
          ) : (
            <Link className="mono hover:underline" to="/memory/repos/$id" params={{ id: memory.originWorkspace }}>
              <R kind="repo">{memory.originWorkspace}</R>
            </Link>
          )}
        </Fact>
        <Fact label={t('d.mem.detail.method')}>{t(`d.mem.method.${memory.originMethod}` as MessageKey)}</Fact>
        <Fact label={t('d.mem.detail.confidence')}>
          <span className="mono">{Math.round(memory.confidence * 100)}%</span>
        </Fact>
        <Fact label={t('d.mem.detail.seen')}>
          <span className="mono">×{memory.count}</span>
        </Fact>
        <Fact label={t('d.mem.detail.created')}>
          <Ago iso={memory.createdAt} nowMs={detail.nowMs} />
        </Fact>
        <Fact label={t('d.mem.c.updated')}>
          <Ago iso={memory.updatedAt} nowMs={detail.nowMs} />
        </Fact>
        <Fact label={t('d.mem.detail.last_used')}>
          <Ago iso={memory.lastUsedAt} nowMs={detail.nowMs} />
        </Fact>
        <Fact label={t('d.mem.detail.version')}>
          <span className="mono">v{memory.version}</span>
        </Fact>
        {detail.supersededByMemory ? (
          <Fact label={t('d.mem.detail.superseded')}>
            <Link className="hover:underline" to="/memory/$id" params={{ id: detail.supersededByMemory.id }}>
              {detail.supersededByMemory.text}
            </Link>
          </Fact>
        ) : null}
        {detail.promotion ? (
          <Fact label={t('d.mem.detail.promotion')}>
            {detail.promotion.status === 'promoted'
              ? t('d.mem.detail.promoted', { kind: detail.promotion.kind ?? '', id: detail.promotion.artifactId ?? '' })
              : t('d.mem.detail.dismissed')}
          </Fact>
        ) : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section id="mem-versions" title={t('d.mem.detail.versions', { n: detail.versions.length })}>
          <MemoryVersions versions={detail.versions} nowMs={detail.nowMs} />
        </Section>
        <div className="space-y-4">
          <Section id="mem-usage" title={t('d.mem.detail.usage')}>
            <MemoryUsageCard detail={detail} />
          </Section>
          <Section id="mem-sources" title={t('d.mem.detail.sources', { n: detail.sources.length })}>
            {detail.sources.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('d.mem.detail.sources_none')}</p>
            ) : (
              <MemorySources sources={detail.sources} nowMs={detail.nowMs} />
            )}
          </Section>
        </div>
      </div>

      {detail.entities.length > 0 ? (
        <Section id="mem-entities" title={t('d.mem.detail.entities')}>
          <div className="flex flex-wrap gap-1.5 px-4 py-3">
            {detail.entities.map((entity) => (
              <Badge key={entity.id} variant="tag" title={entity.kind}>
                {entity.name}
              </Badge>
            ))}
          </div>
        </Section>
      ) : null}

      {detail.related.length > 0 ? (
        <Section id="mem-related" title={t('d.mem.detail.related')}>
          <ul className="divide-y">
            {detail.related.map((row) => (
              <li key={row.id} className="flex items-start gap-3 px-4 py-2.5 text-[13px]">
                <MemoryTypeChip type={row.type} />
                <Link className="min-w-0 flex-1 hover:underline" to="/memory/$id" params={{ id: row.id }}>
                  {row.text}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="lbl">{label}</p>
      <p className="mt-0.5 break-words">{children}</p>
    </div>
  );
}
