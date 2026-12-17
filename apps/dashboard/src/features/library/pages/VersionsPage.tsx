import { DetailFallback } from '@/components/common/PageFallback';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/PageTabs';
import { useVersionsQuery } from '@/services/queries/library/useVersionsQuery';
import { LibraryGate } from '../components/LibraryGate';
import { VersionsView } from '../components/VersionsView';

/** Library > Packages > Versions (apps/web app/library/versions/page.tsx). */
export function VersionsPage() {
  const query = useVersionsQuery();
  return (
    <LibraryGate query={query} fallback={<DetailFallback />}>
      <PageTabs tabs={TABS.packages} className="mx-auto max-w-[1440px]" />
      {query.data ? <VersionsView data={query.data} /> : null}
    </LibraryGate>
  );
}
