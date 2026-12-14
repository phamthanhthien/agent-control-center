import { getRouteApi } from '@tanstack/react-router';
import { DetailFallback } from '@/components/common/PageFallback';
import { useArchifyQuery } from '@/services/queries/archify/useArchifyQuery';
import { ArchifyView } from '../components/ArchifyView';
import { LibraryGate } from '../components/LibraryGate';
import { selectedDiagram } from '../lib/archify';

const route = getRouteApi('/library/archify');

/** Library > Architecture (apps/web app/library/archify/page.tsx). The workspace shown comes from `?repo=`. */
export function ArchifyPage() {
  const { repo } = route.useSearch();
  const query = useArchifyQuery();
  return (
    <LibraryGate query={query} fallback={<DetailFallback />}>
      {query.data ? <ArchifyView data={query.data} selected={selectedDiagram(query.data, repo)} /> : null}
    </LibraryGate>
  );
}
