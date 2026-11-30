import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { McpView } from '@/features/library/components/mcp-view';
import { readMcpData } from '@/lib/server/integrations';

export default function HooksPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <HooksContent />
    </Suspense>
  );
}

async function HooksContent() {
  await connection();
  return <McpView section="hooks" data={await readMcpData()} />;
}
