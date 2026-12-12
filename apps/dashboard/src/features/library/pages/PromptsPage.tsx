import { usePromptsQuery } from '@/services/queries/library/usePromptsQuery';
import type { PromptsData } from '@/services/api/types';
import { LibraryGate } from '../components/LibraryGate';
import { PromptsView } from '../components/PromptsView';

/** Library > Prompts (apps/web app/library/prompts/page.tsx). */
export function PromptsPage() {
  const query = usePromptsQuery();
  return (
    <LibraryGate query={query} fallback={<div data-page="prompts" className="-m-6 h-[calc(100vh-3.25rem)]" />}>
      {query.data ? <PromptsView data={query.data as PromptsData} /> : null}
    </LibraryGate>
  );
}
