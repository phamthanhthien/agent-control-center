import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { SpeckitFlowView } from '@/features/settings/components/speckit-flow-view';
import { readFlowDefaultRows } from '@/features/settings/server/speckit-defaults';

export default function SettingsSpeckitPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SettingsSpeckitContent />
    </Suspense>
  );
}

async function SettingsSpeckitContent() {
  await connection();
  return <SpeckitFlowView rows={readFlowDefaultRows()} />;
}
