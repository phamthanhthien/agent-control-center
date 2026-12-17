import { useMemo } from 'react';
import { getRouteApi } from '@tanstack/react-router';
import { resolveUsageRange, type UsagePreset } from '@/lib/usage-range';
import { searchOfPreset, toRangeParams } from '../lib/insights-search';

const route = getRouteApi('/insights');

/** The range lives in the URL (?range= or ?from=&to=). The range resolved here is what the query asks the server for. */
export function useInsightsNav() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const range = useMemo(() => resolveUsageRange(toRangeParams(search)), [search]);
  return {
    range,
    setPreset: (preset: Exclude<UsagePreset, 'custom'>) => void navigate({ search: searchOfPreset(preset), replace: true, resetScroll: false }),
    setCustom: (from: string, to: string) => void navigate({ search: { from, to }, replace: true, resetScroll: false }),
  };
}
