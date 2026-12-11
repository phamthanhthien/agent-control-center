import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { HealthView } from '@/features/settings/components/health-view';
import { readDashboard, readLocalMachine } from '@/lib/server/dashboard';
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
  const [health, dash] = await Promise.all([readHealth(), readDashboard()]);
  const machine = readLocalMachine();
  // Onboarding has no menu item: it shows up here until the machine is registered and has a workspace.
  const needsSetup = !machine || dash.repos.length === 0;
  return <HealthView initial={health} nowMs={new Date(health.ranAt).getTime()} machine={machine?.machineId ?? '—'} needsSetup={needsSetup} />;
}
