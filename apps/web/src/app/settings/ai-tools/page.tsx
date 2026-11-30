import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { TargetsView } from '@/components/pages/integrations/targets-view';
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
