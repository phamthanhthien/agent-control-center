import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { MemorySettingsView } from '@/features/memory/components/memory-settings';
import { readMemorySettings } from '@/features/memory/server/memory';

export default function MemorySettingsPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <MemorySettingsContent />
    </Suspense>
  );
}

async function MemorySettingsContent() {
  await connection();
  return <MemorySettingsView data={await readMemorySettings()} />;
}
