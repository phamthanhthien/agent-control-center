import { Suspense } from 'react';
import { connection } from 'next/server';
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
  return <InstalledView rows={listInstalled()} />;
}
