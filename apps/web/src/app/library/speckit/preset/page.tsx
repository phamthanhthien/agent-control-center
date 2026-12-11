import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { DetailFallback } from '@/components/common/page-fallback';
import { SpeckitView } from '@/features/library/components/speckit-view';
import { readSpeckitData } from '@/lib/server/integrations';

export default function SpeckitPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SpeckitContent />
    </Suspense>
  );
}

async function SpeckitContent() {
  await connection();
  return (
    <>
      <PageTabs tabs={TABS.speckit} className="mx-auto max-w-[1440px]" />
      <SpeckitView data={await readSpeckitData()} />
    </>
  );
}
