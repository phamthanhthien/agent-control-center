import { Suspense } from 'react';
import { connection } from 'next/server';
import { OverviewView } from '@/features/overview/components/overview-v4';
import { CardGridFallback } from '@/components/common/page-fallback';
import { readMonitor } from '@/lib/server/monitor';
import { readSwitchData } from '@/lib/server/switches';
import { readSessions } from '@/lib/server/sessions';
import { readBudgetTotals } from '@/lib/server/budget-totals';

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
  const budget = readBudgetTotals(monitor.repos.filter((repo) => !repo.disabled && !repo.pathMissing).map((repo) => repo.id));
  return <OverviewView data={{ monitor, sessions: sessions.sessions, health: sessions.health, switches, budget }} />;
}
