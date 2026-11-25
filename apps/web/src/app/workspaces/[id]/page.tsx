import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { RepoView } from '@/components/pages/monitor/repo';
import { readMonitor, ruleVia } from '@/lib/data/monitor';

export default function RepoPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <Repo params={params} />
    </Suspense>
  );
}

async function Repo({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const id = decodeURIComponent((await params).id);
  const data = await readMonitor();
  const repo = data.repos.find((item) => item.id === id);
  if (!repo) notFound();
  const rules = data.rules.map((rule) => ({ ...rule, via: ruleVia(rule, repo.contentMode) }));
  return <RepoView data={data} repo={repo} rules={rules} />;
}
