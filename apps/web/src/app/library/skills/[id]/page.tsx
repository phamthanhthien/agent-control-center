import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { SkillView } from '@/components/pages/registry/skill-view';
import { readSkillDetail } from '@/lib/data/registry';

export default function SkillPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SkillData params={params} />
    </Suspense>
  );
}

async function SkillData({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const detail = await readSkillDetail(decodeURIComponent(id));
  if (!detail) notFound();
  return <SkillView detail={detail} />;
}
