import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { SettingsView } from '@/features/settings/components/settings-view';
import { readSettingsData } from '@/lib/server/system';

export default function SettingsPrivacyPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SettingsContent />
    </Suspense>
  );
}

async function SettingsContent() {
  await connection();
  return <SettingsView part="privacy" data={await readSettingsData()} />;
}
