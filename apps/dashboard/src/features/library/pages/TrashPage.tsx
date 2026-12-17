import { ListFallback } from '@/components/common/PageFallback';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/PageTabs';
import { useTrashQuery } from '@/services/queries/library/useTrashQuery';
import { LibraryGate } from '../components/LibraryGate';
import { TrashView } from '../components/TrashView';

/** Library > Packages > Trash (apps/web app/library/trash/page.tsx). */
export function TrashPage() {
  const query = useTrashQuery();
  return (
    <LibraryGate query={query} fallback={<ListFallback rows={4} />}>
      <div className="mx-auto max-w-[1440px]">
        <PageTabs tabs={TABS.packages} />
        {query.data ? <TrashView items={query.data} /> : null}
      </div>
    </LibraryGate>
  );
}
