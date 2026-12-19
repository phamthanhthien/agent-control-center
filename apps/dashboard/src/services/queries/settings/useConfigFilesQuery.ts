import { queryOptions, useQuery } from '@tanstack/react-query';
import { getConfigDiff, getConfigFiles, getConfigHistory } from '@/services/api/settings';
import { settingsKeys } from './query-keys';

export const configFilesQueryOptions = () =>
  queryOptions({
    queryKey: settingsKeys.configFiles(),
    queryFn: ({ signal }) => getConfigFiles(signal),
  });

/** The files ACC holds copies of (Settings > Config files). */
export function useConfigFilesQuery() {
  return useQuery(configFilesQueryOptions());
}

/** Copies and write log of one file. Fetched only while its row is open. */
export function useConfigHistoryQuery(path: string, enabled: boolean) {
  return useQuery({
    queryKey: settingsKeys.configHistory(path),
    queryFn: ({ signal }) => getConfigHistory(path, signal),
    enabled,
  });
}

/** One copy against the file now. Fetched only while the diff is open. */
export function useConfigDiffQuery(path: string, id: string, enabled: boolean) {
  return useQuery({
    queryKey: settingsKeys.configDiff(path, id),
    queryFn: ({ signal }) => getConfigDiff(path, id, signal),
    enabled,
  });
}
