import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { HandoffSettingsPage } from '@/features/settings/pages/HandoffSettingsPage';
import { handoffSwitchesQueryOptions } from '@/services/queries/handoffs/useHandoffSwitchesQuery';

export const Route = createFileRoute('/settings/handoff')({
  loader: ({ context }) => context.queryClient.ensureQueryData(handoffSwitchesQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: HandoffSettingsPage,
});
