import { useState } from 'react';
import { Icon } from '@/components/common/Icon';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { FormSelect } from '@/components/common/FormSelect';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/hooks/useI18n';
import { ADAPTERS } from '../lib/adapters';
import type { WorkspacesSearch } from '../lib/workspaces-search';
import { filterRepos, STATUS_FILTERS, statusCounts, type Repo } from '../lib/workspaces-state';
import { ReposTable } from './ReposTable';

/** The "All repos" tab: search, status chips, adapter and sort filters (all in the URL), then the table. */
export function ReposPanel({
  repos,
  nowMs,
  enabled,
  search,
  setFilter,
  clear,
}: {
  repos: Repo[];
  nowMs: number;
  enabled: readonly string[];
  search: WorkspacesSearch;
  setFilter: (key: 'q' | 'status' | 'adapter' | 'sort', value: string) => void;
  clear: () => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState(search.q ?? '');
  const list = filterRepos(repos, search, nowMs);
  const counts = statusCounts(repos);
  const status = search.status ?? 'all';
  const adapter = search.adapter ?? 'all';
  // The filter lists the adapters that are switched on, plus the selected one so the control shows its value.
  const adapterOptions = ADAPTERS.filter((a) => enabled.includes(a.id) || a.id === adapter).map((a) => ({ value: a.id, label: a.name }));
  return (
    <Card size="flat" className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
        <div>
          <h2 className="text-[15px] font-semibold">{t('m.ws.all')}</h2>
          <p className="text-xs text-muted-foreground">{t('m.hint.ws.all')}</p>
        </div>
        <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
          {t('m.ws.count', { n: list.length, m: repos.length })}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-4 py-2.5">
        <Label className="sr-only" htmlFor="ws-q">
          {t('m.ws.search')}
        </Label>
        <Input
          id="ws-q"
          type="search"
          className="w-64"
          placeholder={t('m.ws.search.ph')}
          autoComplete="off"
          value={q}
          onChange={(event) => {
            setQ(event.target.value);
            setFilter('q', event.target.value.trim());
          }}
        />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('m.ws.c.status')}>
          {STATUS_FILTERS.map((key) => (
            <Button
              key={key}
              type="button"
              variant="secondary"
              className="aria-pressed:border-transparent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              aria-pressed={status === key}
              onClick={() => setFilter('status', key)}
            >
              {t(`m.ws.f.${key}`)} <span className="tabular-nums opacity-70">{counts[key]}</span>
            </Button>
          ))}
        </div>
        <Label className="sr-only" htmlFor="ws-adapter">
          {t('m.ws.adapter')}
        </Label>
        <FormSelect
          id="ws-adapter"
          value={adapter}
          onValueChange={(value) => setFilter('adapter', value)}
          options={[{ value: 'all', label: t('m.ws.ad.all') }, ...adapterOptions]}
        />
        <span className="ml-auto" />
        <Label className="text-xs text-muted-foreground" htmlFor="ws-sort">
          {t('m.ws.sort')}
        </Label>
        <FormSelect
          id="ws-sort"
          value={search.sort ?? 'drift'}
          onValueChange={(value) => setFilter('sort', value)}
          options={[
            { value: 'drift', label: t('m.ws.sort.drift') },
            { value: 'name', label: t('m.ws.sort.name') },
            { value: 'sync', label: t('m.ws.sort.sync') },
          ]}
        />
      </div>
      {repos.length === 0 ? (
        <EmptyPanel
          icon="folder"
          title={t('d.ws.none_title')}
          text={t('d.ws.none_text')}
          cli="acc workspace add <path>"
          className="rounded-none border-0 shadow-none"
        />
      ) : list.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <Icon n="search" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">{t('m.ws.empty')}</p>
          <p className="text-xs text-muted-foreground">{t('m.ws.empty.h')}</p>
          <Button
            type="button"
            variant="secondary"
            className="mt-3"
            onClick={() => {
              setQ('');
              clear();
            }}
          >
            {t('m.ws.clear')}
          </Button>
        </div>
      ) : (
        <ReposTable repos={list} nowMs={nowMs} enabled={enabled} />
      )}
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">{t('m.ws.foot')}</p>
    </Card>
  );
}
