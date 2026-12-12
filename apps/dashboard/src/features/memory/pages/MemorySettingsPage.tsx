import { ErrorState } from '@/components/common/ErrorState';
import { DetailFallback } from '@/components/common/PageFallback';
import { useMemorySettingsQuery } from '@/services/queries/memory/useMemorySettingsQuery';
import { MemorySettingsView } from '../components/MemorySettings';

/** Memory settings (apps/web app/memory/settings/page.tsx): GET /api/v1/memory/settings, shown by the apps/web view. */
export function MemorySettingsPage() {
  const query = useMemorySettingsQuery();
  if (query.isPending) return <DetailFallback />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <MemorySettingsView data={query.data} />;
}
