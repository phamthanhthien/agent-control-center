import { Suspense } from 'react';
import { connection } from 'next/server';
import { OverviewView } from '@/features/overview/components/overview-v4';
import { CardGridFallback } from '@/components/common/page-fallback';
import { readMonitor } from '@/lib/server/monitor';
import { readSwitchData } from '@/lib/server/switches';
import { readSessions } from '@/lib/server/sessions';

export default function OverviewPage() {
  return (
    <Suspense fallback={<CardGridFallback count={3} />}>
      <Overview />
    </Suspense>
  );
}

async function Overview() {
  await connection();
  const [monitor, sessions, switches] = await Promise.all([readMonitor(), readSessions(), readSwitchData()]);
  return <OverviewView data={{ monitor, sessions: sessions.sessions, health: sessions.health, switches }} />;
}
