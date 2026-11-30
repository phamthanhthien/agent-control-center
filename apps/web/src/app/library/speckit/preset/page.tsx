import { Suspense } from 'react';
import { connection } from 'next/server';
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
  return <SpeckitView data={await readSpeckitData()} />;
}
