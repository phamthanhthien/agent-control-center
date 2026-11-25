import { Suspense } from 'react';
import { connection } from 'next/server';
import { OverviewView } from '@/components/pages/monitor/overview';
import { CardGridFallback } from '@/components/page-fallback';
import { readMonitor } from '@/lib/data/monitor';

export default function OverviewPage() {
  return (
    <Suspense fallback={<CardGridFallback count={4} />}>
      <Overview />
    </Suspense>
  );
}

async function Overview() {
  await connection();
  return <OverviewView data={await readMonitor()} />;
}
