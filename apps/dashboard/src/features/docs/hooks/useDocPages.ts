import { useMemo } from 'react';
import { useLocale } from '@/hooks/usePrefs';
import { useDocsQuery } from '@/services/queries/docs/useDocsQuery';
import { buildDocPages, type DocPage } from '../lib/docs';

/** The docs pages in the language of the dashboard, and the state of the read. */
export function useDocPages(): { pages: DocPage[]; query: ReturnType<typeof useDocsQuery> } {
  const locale = useLocale();
  const query = useDocsQuery();
  const files = query.data?.files;
  const pages = useMemo(() => buildDocPages(files ?? [], locale), [files, locale]);
  return { pages, query };
}
