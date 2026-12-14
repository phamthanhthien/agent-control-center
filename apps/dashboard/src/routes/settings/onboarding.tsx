import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { OnboardingPage } from '@/features/settings/pages/OnboardingPage';
import { onboardingQueryOptions } from '@/services/queries/setup/useOnboardingQuery';

export const Route = createFileRoute('/settings/onboarding')({
  loader: ({ context }) => context.queryClient.ensureQueryData(onboardingQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={2} rows={4} />,
  component: OnboardingPage,
});
