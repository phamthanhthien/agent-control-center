import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { DetailFallback } from '@/components/common/page-fallback';
import { McpView } from '@/features/library/components/mcp-view';
import { readMcpData } from '@/lib/server/integrations';

export default function McpPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <McpContent />
    </Suspense>
  );
}

async function McpContent() {
  await connection();
  return (
    <>
      <PageTabs tabs={TABS.mcp} className="mx-auto max-w-[1440px]" />
      <McpView data={await readMcpData()} />
    </>
  );
}
