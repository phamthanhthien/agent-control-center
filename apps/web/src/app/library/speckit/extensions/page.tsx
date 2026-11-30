import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { SpeckitExtensionsView } from '@/features/library/components/speckit-extensions';
import { readSpeckitExtensions } from '@/lib/server/integrations';

export default function SpeckitExtensionsPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <ExtensionsContent />
    </Suspense>
  );
}

async function ExtensionsContent() {
  await connection();
  return <SpeckitExtensionsView items={await readSpeckitExtensions()} />;
}
