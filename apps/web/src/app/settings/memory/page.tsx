import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { MemorySettingsView } from '@/features/memory/components/memory-settings';
import { readMemorySettings } from '@/features/memory/server/memory';

export default function SettingsMemoryPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SettingsMemoryContent />
    </Suspense>
  );
}

async function SettingsMemoryContent() {
  await connection();
  return <MemorySettingsView data={await readMemorySettings()} />;
}
