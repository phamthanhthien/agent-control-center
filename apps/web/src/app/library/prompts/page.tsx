import { Suspense } from 'react';
import { connection } from 'next/server';
import { PromptsView } from '@/features/library/components/prompts-view';
import { readPrompts } from '@/features/library/server/registry';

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
