import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { MemorySettingsView } from '@/components/pages/memory/memory-settings';
import { readMemorySettings } from '@/lib/memory';

export default function SettingsMemoryPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SettingsMemoryContent />
    </Suspense>
  );
}

async function SettingsMemoryContent() {
  await connection();
  return <MemorySettingsView data={readMemorySettings()} />;
}
