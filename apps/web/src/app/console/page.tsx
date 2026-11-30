import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { ConsoleView } from '@/features/console/components/console-view';
import { readConsoleData } from '@/lib/server/integrations';

export default function AgentConsolePage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <ConsoleContent />
    </Suspense>
  );
}

async function ConsoleContent() {
  await connection();
  return <ConsoleView data={await readConsoleData()} />;
}
