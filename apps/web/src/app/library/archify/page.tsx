import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { ArchifyView } from '@/features/library/components/archify-view';
import { readArchifyPage } from '@/features/library/server/archify';

export default function ArchifyPage({ searchParams }: { searchParams: Promise<{ repo?: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <ArchifyContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ArchifyContent({ searchParams }: { searchParams: Promise<{ repo?: string }> }) {
  await connection();
  const { repo } = await searchParams;
  const data = await readArchifyPage();
  const selected = repo && data.repos.some((item) => item.id === repo) ? repo : 'overview';
  return <ArchifyView data={data} selected={selected} />;
}
