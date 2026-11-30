import { Suspense } from 'react';
import { connection } from 'next/server';
import { CardGridFallback } from '@/components/page-fallback';
import { MachinesView } from '@/components/pages/monitor/machines';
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
