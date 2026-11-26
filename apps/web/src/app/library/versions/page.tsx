import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { VersionsView } from '@/components/pages/registry/versions-view';
import { readVersions } from '@/lib/data/registry';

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
