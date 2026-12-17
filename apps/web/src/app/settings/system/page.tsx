import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { DetailFallback } from '@/components/common/page-fallback';
import { SettingsView } from '@/features/settings/components/settings-view';
import { readSettingsData } from '@/lib/server/system';

export default function SettingsSystemPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SettingsContent />
    </Suspense>
  );
}

async function SettingsContent() {
  await connection();
  return (
    <>
      <PageTabs tabs={TABS.system} className="mx-auto max-w-4xl" />
      <SettingsView part="system" data={await readSettingsData()} />
    </>
  );
}
