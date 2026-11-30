import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { OnboardingView } from '@/features/settings/components/onboarding-view';
import { readOnboardingData } from '@/lib/server/system';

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
