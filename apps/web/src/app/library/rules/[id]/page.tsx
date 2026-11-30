import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { RuleView } from '@/features/library/components/rule-view';
import { readRuleDetail } from '@/features/library/server/registry';

export default function RulePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <RuleData params={params} />
    </Suspense>
  );
}

async function RuleData({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const detail = await readRuleDetail(decodeURIComponent(id));
  if (!detail) notFound();
  return <RuleView detail={detail} />;
}
