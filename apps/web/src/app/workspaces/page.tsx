import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/page-fallback';
import { WorkspaceBoard } from '@/components/workspace-board';
import { readDashboard } from '@/lib/dashboard';

export default function WorkspacesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Workspaces</h1>
      <Suspense fallback={<ListFallback />}>
        <WorkspacesBoard searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function WorkspacesBoard({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const params = await searchParams;
  const tab = params.tab === 'drift' ? 'drift' : 'all';
  const data = await readDashboard();
  return <WorkspaceBoard repos={data.repos} tab={tab} />;
}
