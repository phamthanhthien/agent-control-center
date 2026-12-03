import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { ToolsView } from '@/features/library/components/tools-view';
import { readToolsData } from '@/features/library/server/tools';

export default function ToolsPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <ToolsContent />
    </Suspense>
  );
}

async function ToolsContent() {
  await connection();
  return <ToolsView data={await readToolsData()} />;
}
