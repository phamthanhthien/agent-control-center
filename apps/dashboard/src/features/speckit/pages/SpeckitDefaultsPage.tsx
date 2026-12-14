import { DetailFallback } from '@/components/common/PageFallback';
import { LibraryGate } from '@/features/library/components/LibraryGate';
import { useFlowDefaultsQuery } from '@/services/queries/speckit/useFlowDefaultsQuery';
import { SpeckitFlowView } from '../components/SpeckitFlowView';
import { SpeckitTabs } from '../components/SpeckitTabs';

/** Library > Spec Kit > Defaults (apps/web app/library/speckit/defaults/page.tsx): ACC's default switch of the six core steps. */
export function SpeckitDefaultsPage() {
  const query = useFlowDefaultsQuery();
  return (
    <div data-page="speckit-defaults" className="mx-auto max-w-[1440px]">
      <SpeckitTabs current="defaults" />
      <div className="mt-5">
        <LibraryGate query={query} fallback={<DetailFallback />}>
          {query.data ? <SpeckitFlowView rows={query.data.rows} /> : null}
        </LibraryGate>
      </div>
    </div>
  );
}
