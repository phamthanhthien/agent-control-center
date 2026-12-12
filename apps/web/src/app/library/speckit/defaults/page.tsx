import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { DetailFallback } from '@/components/common/page-fallback';
import { SpeckitFlowView } from '@/features/settings/components/speckit-flow-view';
import { readFlowDefaultRows } from '@/features/settings/server/speckit-defaults';

export default function SpeckitDefaultsPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SpeckitDefaultsContent />
    </Suspense>
  );
}

async function SpeckitDefaultsContent() {
  await connection();
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageTabs tabs={TABS.speckit} />
      <SpeckitFlowView rows={readFlowDefaultRows()} />
    </div>
  );
}
