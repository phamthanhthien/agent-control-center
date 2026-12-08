import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/common/page-fallback';
import { InsightsView } from '@/features/insights/components/insights';
import { readInsightsPage } from '@/lib/server/usage';
import type { UsageRangeParams } from '@/lib/usage-range';

export default function InsightsPage({ searchParams }: { searchParams: Promise<UsageRangeParams> }) {
  return (
    <Suspense fallback={<ListFallback rows={8} />}>
      <Insights searchParams={searchParams} />
    </Suspense>
  );
}

async function Insights({ searchParams }: { searchParams: Promise<UsageRangeParams> }) {
  await connection();
  return <InsightsView data={await readInsightsPage(await searchParams)} />;
}
