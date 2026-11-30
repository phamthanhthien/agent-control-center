import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { McpView } from '@/features/library/components/mcp-view';
import { readMcpData } from '@/lib/server/integrations';

export default function McpPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <McpContent />
    </Suspense>
  );
}

async function McpContent() {
  await connection();
  return <McpView data={await readMcpData()} />;
}
