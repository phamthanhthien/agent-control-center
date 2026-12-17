import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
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
  return (
    <>
      <PageTabs tabs={TABS.insights} className="mx-auto max-w-[1440px]" />
      <InsightsView data={await readInsightsPage(await searchParams)} />
    </>
  );
}
