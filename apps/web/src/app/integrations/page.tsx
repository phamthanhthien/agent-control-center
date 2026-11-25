import { Suspense } from 'react';
import { connection } from 'next/server';
import { listTargets, speckitStatus } from '@acc/cli';
import { ListFallback } from '@/components/page-fallback';
import { readDashboard } from '@/lib/dashboard';

export default function IntegrationsPage() {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Integrations</h1>
      <Suspense fallback={<ListFallback rows={1} />}>
        <IntegrationsSummary />
      </Suspense>
    </main>
  );
}

async function IntegrationsSummary() {
  await connection();
  const targets = listTargets(process.cwd());
  const speckit = speckitStatus(process.cwd());
  const data = await readDashboard();
  return (
    <p className="text-sm text-muted-foreground">
      {targets.filter((target) => target.enabled).length} adapters enabled. Spec Kit CLI: {speckit.specifyVersion ?? 'not installed'}. {data.repos.length}{' '}
      synced repos.
    </p>
  );
}
