import { useEffect, useState } from 'react';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import {
  MEMORY_METHODS,
  MEMORY_SCOPES,
  MEMORY_STATUSES,
  MEMORY_TYPES,
  activeMemoryFilters,
  type MemoryFilterKey,
  type MemorySearch,
} from '../lib/memory-search';

const options = (values: readonly string[], label: (value: string) => string) => values.map((value) => ({ value, label: label(value) }));

/** The filter row of the list: text search, repo, scope, type, status, how it was made, and pinned only. */
export function MemoryToolbar({
  search,
  repos,
  setFilter,
  clear,
}: {
  search: MemorySearch;
  repos: string[];
  setFilter: (key: MemoryFilterKey, value: string | number | null) => void;
  clear: () => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState(search.q ?? '');
  // The URL is the source of truth: a cleared filter or a back navigation resets the box.
  useEffect(() => setQ(search.q ?? ''), [search.q]);
  const select = (id: string, label: string, key: MemoryFilterKey, value: string | undefined, list: { value: string; label: string }[]) => (
    <>
      <Label className="sr-only" htmlFor={id}>
        {label}
      </Label>
      <FormSelect id={id} value={value ?? ''} emptyLabel={label} onValueChange={(next) => setFilter(key, next || null)} options={list} />
    </>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
      <form
        role="search"
        className="mr-auto flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setFilter('q', q.trim() || null);
        }}
      >
        <Label className="sr-only" htmlFor="mem-q">
          {t('d.mem.search')}
        </Label>
        <Input
          id="mem-q"
          type="search"
          value={q}
          maxLength={200}
          placeholder={t('d.mem.search')}
          className="w-64"
          onChange={(event) => setQ(event.target.value)}
        />
        <Button type="submit" variant="secondary">
          <Icon n="search" />
          {t('d.mem.search_go')}
        </Button>
      </form>
      {select(
        'mem-repo',
        t('d.mem.f.repo'),
        'repo',
        search.repo,
        repos.map((repo) => ({ value: repo, label: repo }))
      )}
      {select(
        'mem-scope',
        t('d.mem.f.scope'),
        'scope',
        search.scope,
        options(MEMORY_SCOPES, (value) => t(`d.mem.scope.${value}` as MessageKey))
      )}
      {select(
        'mem-type',
        t('d.mem.f.type'),
        'type',
        search.type,
        options(MEMORY_TYPES, (value) => t(`d.mem.type.${value}` as MessageKey))
      )}
      {select(
        'mem-status',
        t('d.mem.f.status'),
        'status',
        search.status,
        options(MEMORY_STATUSES, (value) => t(`d.mem.status.${value}` as MessageKey))
      )}
      {select(
        'mem-method',
        t('d.mem.f.method'),
        'method',
        search.method,
        options(MEMORY_METHODS, (value) => t(`d.mem.method.${value}` as MessageKey))
      )}
      <Button
        type="button"
        variant={search.pinned ? 'default' : 'secondary'}
        aria-pressed={Boolean(search.pinned)}
        onClick={() => setFilter('pinned', search.pinned ? null : 1)}
      >
        <Icon n="pointer" />
        {t('d.mem.f.pinned')}
      </Button>
      {activeMemoryFilters(search) > 0 ? (
        <Button type="button" variant="ghost" onClick={clear}>
          {t('s.s.f.clear')}
        </Button>
      ) : null}
    </div>
  );
}
