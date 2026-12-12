import { DetailFallback } from '@/components/common/PageFallback';
import { useToolsQuery } from '@/services/queries/library/useToolsQuery';
import { LibraryGate } from '../components/LibraryGate';
import { ToolsView } from '../components/ToolsView';

/** Library > Tools (apps/web app/library/tools/page.tsx). */
export function ToolsPage() {
  const query = useToolsQuery();
  return (
    <LibraryGate query={query} fallback={<DetailFallback />}>
      {query.data ? <ToolsView data={query.data} /> : null}
    </LibraryGate>
  );
}
