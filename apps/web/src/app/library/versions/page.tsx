import { Suspense } from 'react';
import { connection } from 'next/server';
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
  return <VersionsView data={await readVersions()} />;
}
