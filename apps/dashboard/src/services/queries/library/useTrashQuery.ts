import { queryOptions, useQuery } from '@tanstack/react-query';
import { getTrash } from '@/services/api/library';
import { libraryKeys } from './query-keys';

export const trashQueryOptions = () =>
  queryOptions({
    queryKey: libraryKeys.trash(),
    queryFn: ({ signal }) => getTrash(signal),
    meta: { ignoreError: true },
  });

export function useTrashQuery() {
  return useQuery(trashQueryOptions());
}
