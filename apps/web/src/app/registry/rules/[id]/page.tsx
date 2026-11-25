import Link from 'next/link';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { DetailFallback } from '@/components/page-fallback';
import { appliedTargets, readCatalog } from '@/lib/catalog';
import { renderMarkdown } from '@/lib/markdown';

export default function RuleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="flex flex-col gap-4 p-6">
      <Link href="/registry" className="text-sm text-muted-foreground">
        ← Library
      </Link>
      <Suspense fallback={<DetailFallback />}>
        <RuleDetail params={params} />
      </Suspense>
    </main>
  );
}

async function RuleDetail({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const { registry, config, targets } = readCatalog();
  const rule = registry.rules.find((item) => item.id === id);
  if (!rule) notFound();
  return (
    <>
      <h1 className="text-xl font-semibold">{rule.title}</h1>
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
        <dt className="text-muted-foreground">Id</dt>
        <dd className="font-mono text-xs">{rule.id}</dd>
        <dt className="text-muted-foreground">Activation</dt>
        <dd>{rule.activation}</dd>
        <dt className="text-muted-foreground">Scope</dt>
        <dd>{rule.scope}</dd>
        <dt className="text-muted-foreground">Flags</dt>
        <dd>{[rule.critical ? 'critical' : null, rule.locked ? 'locked' : null].filter(Boolean).join(', ') || 'none'}</dd>
        <dt className="text-muted-foreground">Globs</dt>
        <dd>{rule.globs?.join(', ') || '—'}</dd>
        <dt className="text-muted-foreground">Version</dt>
        <dd>
          rules@{config.rulesVersion} · {rule.contentHash.slice(0, 12)}
        </dd>
        <dt className="text-muted-foreground">Applied</dt>
        <dd>{appliedTargets(rule, targets).join(', ') || 'no enabled adapter'}</dd>
        <dt className="text-muted-foreground">Source</dt>
        <dd className="font-mono text-xs">{rule.sourcePath}</dd>
      </dl>
      <article className="prose-sm max-w-3xl" dangerouslySetInnerHTML={{ __html: renderMarkdown(rule.body) }} />
    </>
  );
}
