import Link from 'next/link';
import { connection } from 'next/server';
import { PageTransitionShared } from '@/components/animate-ui/components/page-transition';
import { hints } from '@/lib/i18n';
import { readDashboard } from '@/lib/dashboard';

export default async function WorkspacesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const params = await searchParams;
  const tab = params.tab === 'drift' ? 'drift' : 'all';
  const data = await readDashboard();
  const rows = tab === 'drift' ? data.repos.filter((repo) => repo.drift > 0) : data.repos;
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Workspaces</h1>
      <div className="flex gap-2 text-sm">
        <Link
          href="/workspaces"
          transitionTypes={['push']}
          className={`rounded-md px-3 py-1 ${tab === 'all' ? 'bg-primary text-primary-foreground' : 'border'}`}
        >
          All repos
        </Link>
        <Link
          href="/workspaces?tab=drift"
          transitionTypes={['push']}
          className={`rounded-md px-3 py-1 ${tab === 'drift' ? 'bg-primary text-primary-foreground' : 'border'}`}
          title={hints.en.drift}
        >
          Drift
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No repositories yet. Run acc sync in a repo.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((repo) => (
            <li key={repo.id}>
              <Link href={`/workspaces/${repo.id}`} className="flex items-center justify-between rounded-lg border bg-card px-3 py-2">
                <PageTransitionShared name={`repo-${repo.id}`} className="font-medium">
                  <span data-redact>{repo.id}</span>
                </PageTransitionShared>
                <span className={repo.drift > 0 ? 'text-xs text-drift' : 'text-xs text-synced'}>{repo.drift > 0 ? `${repo.drift} drift` : 'Synced'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
