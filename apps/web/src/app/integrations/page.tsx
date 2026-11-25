import { connection } from 'next/server';
import { listTargets, speckitStatus } from '@acc/cli';
import { readDashboard } from '@/lib/dashboard';

export default async function IntegrationsPage() {
  await connection();
  const targets = listTargets(process.cwd());
  const speckit = speckitStatus(process.cwd());
  const data = await readDashboard();
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Integrations</h1>
      <p className="text-sm text-muted-foreground">
        {targets.filter((target) => target.enabled).length} adapters enabled. Spec Kit CLI: {speckit.specifyVersion ?? 'not installed'}. {data.repos.length}{' '}
        synced repos.
      </p>
    </main>
  );
}
