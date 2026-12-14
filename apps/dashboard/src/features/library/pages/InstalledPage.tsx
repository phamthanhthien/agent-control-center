import { ListFallback } from '@/components/common/PageFallback';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/PageTabs';
import { useInstalledQuery } from '@/services/queries/library/useInstalledQuery';
import { InstalledView } from '../components/InstalledView';
import { LibraryGate } from '../components/LibraryGate';

/** Library > Packages > Installed (apps/web app/library/installed/page.tsx). */
export function InstalledPage() {
  const query = useInstalledQuery();
  return (
    <LibraryGate query={query} fallback={<ListFallback rows={4} />}>
      <div className="mx-auto max-w-[1440px]">
        <PageTabs tabs={TABS.packages} />
        {query.data ? <InstalledView rows={query.data} /> : null}
      </div>
    </LibraryGate>
  );
}
