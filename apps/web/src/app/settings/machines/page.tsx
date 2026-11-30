import { Suspense } from 'react';
import { connection } from 'next/server';
import { CardGridFallback } from '@/components/common/page-fallback';
import { MachinesView } from '@/features/settings/components/machines';
import { readMonitor } from '@/lib/server/monitor';

export default function MachinesPage() {
  return (
    <Suspense fallback={<CardGridFallback count={2} />}>
      <Machines />
    </Suspense>
  );
}

async function Machines() {
  await connection();
  return <MachinesView data={await readMonitor()} />;
}
