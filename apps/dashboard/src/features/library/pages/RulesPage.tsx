import { ListFallback } from '@/components/common/PageFallback';
import { HashRedirect } from '@/components/layout/HashRedirect';
import { useAllSwitchesQuery } from '@/services/queries/library/useSwitchesQuery';
import { LibraryGate } from '../components/LibraryGate';
import { RulesList } from '../components/SwitchList';

const REDIRECTS = { '#skills': '/library/skills' };

/** Library > Rules (apps/web app/library/rules/page.tsx). */
export function RulesPage() {
  const query = useAllSwitchesQuery();
  return (
    <>
      <HashRedirect map={REDIRECTS} />
      <LibraryGate query={query} fallback={<ListFallback rows={8} />}>
        {query.data ? <RulesList data={query.data} /> : null}
      </LibraryGate>
    </>
  );
}
