import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/common/page-fallback';
import { WorkspacesView } from '@/features/workspaces/components/workspaces';
import { readMonitor } from '@/lib/server/monitor';

export default function WorkspacesPage() {
  return (
    <Suspense fallback={<ListFallback rows={6} />}>
      <Workspaces />
    </Suspense>
  );
}

async function Workspaces() {
  await connection();
  const monitor = await readMonitor();
  // Send the page only what it renders: the other fields can be megabytes on a large home.
  return <WorkspacesView data={{ nowMs: monitor.nowMs, rulesVersion: monitor.rulesVersion, repos: monitor.repos, drift: monitor.drift }} />;
}
