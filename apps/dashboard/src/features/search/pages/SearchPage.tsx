import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo } from 'react';
import { ListFallback } from '@/components/common/PageFallback';
import { ErrorState } from '@/components/common/ErrorState';
import { useSearchQuery } from '@/services/queries/shell/useSearchQuery';
import { SearchView } from '../components/SearchView';
import { toSearchDocs } from '../lib/search-docs';

/** Search (apps/web app/search/page.tsx): the list reads GET /api/v1/search; the query lives in the URL (?q=). */
export function SearchPage() {
  const query = useSearchQuery();
  const { q } = useSearch({ from: '/search' });
  const navigate = useNavigate({ from: '/search' });
  const entries = query.data;
  const docs = useMemo(() => toSearchDocs(entries ?? []), [entries]);
  if (query.isPending) return <ListFallback />;
  if (query.isError || !entries) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <SearchView
      docs={docs}
      entries={entries}
      initialQ={q ?? ''}
      onQueryChange={(next) => void navigate({ search: next ? { q: next } : {}, replace: true, resetScroll: false })}
    />
  );
}
