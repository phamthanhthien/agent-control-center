import { ListFallback } from '@/components/common/PageFallback';
import { useAllSwitchesQuery } from '@/services/queries/library/useSwitchesQuery';
import { LibraryGate } from '../components/LibraryGate';
import { SkillsList } from '../components/SwitchList';

/** Library > Skills (apps/web app/library/skills/page.tsx). */
export function SkillsPage() {
  const query = useAllSwitchesQuery();
  return (
    <LibraryGate query={query} fallback={<ListFallback rows={8} />}>
      {query.data ? <SkillsList data={query.data} /> : null}
    </LibraryGate>
  );
}
