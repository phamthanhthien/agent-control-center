import { connection } from 'next/server';
import { WorkspaceBoard } from '@/components/workspace-board';
import { readDashboard } from '@/lib/dashboard';

export default async function WorkspacesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const params = await searchParams;
  const tab = params.tab === 'drift' ? 'drift' : 'all';
  const data = await readDashboard();
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Workspaces</h1>
      <WorkspaceBoard repos={data.repos} tab={tab} />
    </main>
  );
}
