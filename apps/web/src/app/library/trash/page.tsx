import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { trashList } from '@acc/cli';
import { ListFallback } from '@/components/common/page-fallback';
import { TrashView } from '@/features/library/components/trash-view';

export default function LibraryTrashPage() {
  return (
    <Suspense fallback={<ListFallback rows={4} />}>
      <TrashData />
    </Suspense>
  );
}

async function TrashData() {
  await connection();
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageTabs tabs={TABS.packages} />
      <TrashView items={trashList()} />
    </div>
  );
}
