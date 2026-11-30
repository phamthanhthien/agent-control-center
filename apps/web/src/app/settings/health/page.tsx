import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { HealthView } from '@/features/settings/components/health-view';
import { readLocalMachine } from '@/lib/server/dashboard';
import { readHealth } from '@/lib/server/health';

export default function HealthPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <HealthContent />
    </Suspense>
  );
}

async function HealthContent() {
  await connection();
  const health = await readHealth();
  return <HealthView initial={health} nowMs={new Date(health.ranAt).getTime()} machine={readLocalMachine()?.machineId ?? '—'} />;
}
