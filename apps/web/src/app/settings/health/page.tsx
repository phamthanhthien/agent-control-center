import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { HealthView } from '@/components/pages/system/health-view';
import { readLocalMachine } from '@/lib/dashboard';
import { readHealth } from '@/lib/data/health';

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
