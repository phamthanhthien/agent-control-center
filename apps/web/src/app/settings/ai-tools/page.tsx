import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { TargetsView } from '@/features/settings/components/targets-view';
import { readTargetsData } from '@/lib/server/integrations';

export default function TargetsPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <TargetsContent />
    </Suspense>
  );
}

async function TargetsContent() {
  await connection();
  return <TargetsView data={await readTargetsData()} />;
}
