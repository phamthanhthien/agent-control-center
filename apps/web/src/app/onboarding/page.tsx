import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { OnboardingView } from '@/components/pages/system/onboarding-view';
import { readOnboardingData } from '@/lib/data/system';

export default function OnboardingPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <OnboardingContent />
    </Suspense>
  );
}

async function OnboardingContent() {
  await connection();
  return <OnboardingView data={await readOnboardingData()} />;
}
