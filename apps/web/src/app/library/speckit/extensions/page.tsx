import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { DetailFallback } from '@/components/common/page-fallback';
import { SpeckitExtensionsView } from '@/features/library/components/speckit-extensions';
import { readSpeckitExtensions } from '@/lib/server/integrations';

export default function SpeckitExtensionsPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <ExtensionsContent />
    </Suspense>
  );
}

async function ExtensionsContent() {
  await connection();
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageTabs tabs={TABS.speckit} />
      <SpeckitExtensionsView items={await readSpeckitExtensions()} />
    </div>
  );
}
