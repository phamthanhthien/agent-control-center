'use client';

import { EmptyState } from '@/components/common/empty-state';
import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { DOCS_DICT } from '@/features/docs/dict';

export function DocsEmpty() {
  const locale = useLocale();
  return <EmptyState icon="help" tone="bg-muted text-muted-foreground" title={pick(DOCS_DICT.empty_title, locale)} text={pick(DOCS_DICT.empty_text, locale)} />;
}
