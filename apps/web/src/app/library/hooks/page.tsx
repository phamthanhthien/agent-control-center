import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { DetailFallback } from '@/components/common/page-fallback';
import { McpView } from '@/features/library/components/mcp-view';
import { readMcpData } from '@/lib/server/integrations';

export default function HooksPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <HooksContent />
    </Suspense>
  );
}

async function HooksContent() {
  await connection();
  return (
    <>
      <PageTabs tabs={TABS.mcp} className="mx-auto max-w-[1440px]" />
      <McpView section="hooks" data={await readMcpData()} />
    </>
  );
}
