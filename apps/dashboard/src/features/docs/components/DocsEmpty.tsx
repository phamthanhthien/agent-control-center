import { EmptyState } from '@/components/common/EmptyState';
import { pick } from '@/hooks/useT';
import { useLocale } from '@/hooks/usePrefs';
import { DOCS_DICT } from '@/features/docs/lib/docs-dict';

export function DocsEmpty() {
  const locale = useLocale();
  return <EmptyState icon="help" tone="bg-muted text-muted-foreground" title={pick(DOCS_DICT.empty_title, locale)} text={pick(DOCS_DICT.empty_text, locale)} />;
}
