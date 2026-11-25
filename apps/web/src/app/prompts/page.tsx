import { Suspense } from 'react';
import { connection } from 'next/server';
import { PromptsView } from '@/components/pages/registry/prompts-view';
import { readPrompts } from '@/lib/data/registry';

export default function PromptsPage() {
  return (
    <Suspense fallback={<div data-page="prompts" className="-m-6 h-[calc(100vh-3.25rem)]" />}>
      <PromptsData />
    </Suspense>
  );
}

async function PromptsData() {
  await connection();
  return <PromptsView data={await readPrompts()} />;
}
