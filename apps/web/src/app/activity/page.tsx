import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/page-fallback';
import { ActivityView } from '@/components/pages/monitor/activity';
import { readMonitor } from '@/lib/data/monitor';

export default function ActivityPage() {
  return (
    <Suspense fallback={<ListFallback rows={6} />}>
      <Activity />
    </Suspense>
  );
}

async function Activity() {
  await connection();
  return <ActivityView data={await readMonitor()} />;
}
