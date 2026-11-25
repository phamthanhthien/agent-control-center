import Link from 'next/link';
import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { PageTransitionShared } from '@/components/animate-ui/components/page-transition';
import { readRepo } from '@/lib/dashboard';

export default async function RepoPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const data = await readRepo(id);
  if (!data) notFound();
  return (
    <main className="flex flex-col gap-4 p-6">
      <Link href="/workspaces" transitionTypes={['nav-back']} className="text-sm text-muted-foreground">
        ← Back to workspaces
      </Link>
      <PageTransitionShared name={`repo-${data.repo.id}`}>
        <h1 className="text-xl font-semibold">{data.repo.id}</h1>
      </PageTransitionShared>
      <p className="font-mono text-xs text-muted-foreground">{data.repo.path}</p>
      <ul className="flex flex-col gap-1 text-sm">
        {data.files.map((file) => (
          <li key={file.path} className="flex justify-between gap-4 rounded-md border px-3 py-2">
            <span className="truncate font-mono text-xs">{file.path}</span>
            <span className={file.status === 'drift' ? 'text-drift' : 'text-muted-foreground'}>{file.status}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
