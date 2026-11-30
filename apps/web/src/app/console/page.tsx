import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { ConsoleView } from '@/components/pages/integrations/console-view';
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
