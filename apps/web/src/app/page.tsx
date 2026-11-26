import { Suspense } from 'react';
import { connection } from 'next/server';
import { OverviewView } from '@/components/pages/monitor/overview-v4';
import { CardGridFallback } from '@/components/page-fallback';
import { readMonitor } from '@/lib/data/monitor';
import { readSwitchData } from '@/lib/data/switches';
import { readSessions } from '@/lib/sessions';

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
