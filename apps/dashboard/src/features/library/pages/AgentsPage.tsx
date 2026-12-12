import { DetailFallback } from '@/components/common/PageFallback';
import { useAgentsQuery } from '@/services/queries/library/useAgentsQuery';
import type { AgentsData } from '@/services/api/types';
import { LibraryGate } from '../components/LibraryGate';
import { AgentsView } from '../components/AgentsView';

/** Library > Agents (apps/web app/library/agents/page.tsx). */
export function AgentsPage() {
  const query = useAgentsQuery();
  return (
    <LibraryGate query={query} fallback={<DetailFallback />}>
      {query.data ? <AgentsView data={query.data as AgentsData} /> : null}
    </LibraryGate>
  );
}
