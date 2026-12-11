import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { listInstalled } from '@acc/cli';
import { ListFallback } from '@/components/common/page-fallback';
import { InstalledView } from '@/features/library/components/installed-view';

export default function LibraryInstalledPage() {
  return (
    <Suspense fallback={<ListFallback rows={4} />}>
      <InstalledData />
    </Suspense>
  );
}

async function InstalledData() {
  await connection();
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageTabs tabs={TABS.packages} />
      <InstalledView rows={listInstalled()} />
    </div>
  );
}
