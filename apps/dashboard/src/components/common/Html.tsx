import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';

type As = 'span' | 'p' | 'h1' | 'h2' | 'h3' | 'b' | 'div';

/**
 * Dictionary text that may hold inline markup (`<b>`, `<code>`), as in apps/web's `L`. Only for the static
 * dictionaries in src/configs/locales; never pass text from the server here.
 */
export function Html({ k, as: Tag = 'span', className }: { k: MessageKey; as?: As; className?: string }) {
  const { t } = useI18n();
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: t(k) }} />;
}
