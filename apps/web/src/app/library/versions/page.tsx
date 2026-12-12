import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { DetailFallback } from '@/components/common/page-fallback';
import { VersionsView } from '@/features/library/components/versions-view';
import { readVersions } from '@/features/library/server/registry';

export default function VersionsPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <VersionsData />
    </Suspense>
  );
}

async function VersionsData() {
  await connection();
  return (
    <>
      <PageTabs tabs={TABS.packages} className="mx-auto max-w-[1440px]" />
      <VersionsView data={await readVersions()} />
    </>
  );
}
