import { Suspense } from 'react';
import { connection } from 'next/server';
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
  return <TrashView items={trashList()} />;
}
