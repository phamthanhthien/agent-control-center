import Link from 'next/link';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { DetailFallback } from '@/components/page-fallback';
import { readCatalog, skillTargets } from '@/lib/catalog';
import { renderMarkdown } from '@/lib/markdown';

export default function SkillDetailPage({ params }: { params: Promise<{ name: string }> }) {
  return (
    <main className="flex flex-col gap-4 p-6">
      <Link href="/registry" className="text-sm text-muted-foreground">
        ← Library
      </Link>
      <Suspense fallback={<DetailFallback />}>
        <SkillDetail params={params} />
      </Suspense>
    </main>
  );
}

async function SkillDetail({ params }: { params: Promise<{ name: string }> }) {
  await connection();
  const { name } = await params;
  const { registry, config, targets } = readCatalog();
  const skill = registry.skills.find((item) => item.name === name);
  if (!skill) notFound();
  return (
    <>
      <h1 className="text-xl font-semibold">{skill.name}</h1>
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
        <dt className="text-muted-foreground">Description</dt>
        <dd>{skill.description}</dd>
        <dt className="text-muted-foreground">Invocation</dt>
        <dd>{skill.invocation}</dd>
        <dt className="text-muted-foreground">Scope</dt>
        <dd>{skill.scope}</dd>
        <dt className="text-muted-foreground">Version</dt>
        <dd>
          rules@{config.rulesVersion} · {skill.contentHash.slice(0, 12)}
        </dd>
        <dt className="text-muted-foreground">Applied</dt>
        <dd>{skillTargets(skill, targets).join(', ') || 'no enabled adapter'}</dd>
      </dl>
      <article dangerouslySetInnerHTML={{ __html: renderMarkdown(skill.body) }} />
    </>
  );
}
