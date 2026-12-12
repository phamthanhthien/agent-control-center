import type { ElementType, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { translate } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { stripTags } from '@/lib/format';
import { Icon } from './Icon';

/** Glossary tip (`tip.<k>` in the dictionary). Static dictionary HTML only. */
function useTip(k?: string) {
  const { locale } = useI18n();
  const key = k ? `tip.${k}` : '';
  const html = key ? translate(locale, key) : '';
  return html && html !== key ? { html, plain: stripTags(html) } : null;
}

/**
 * Tooltip from the glossary (apps/web `Tip`). Without children it renders the small (i) button; with children the
 * element itself is the trigger.
 */
export function Tip({
  k,
  raw,
  children,
  as = 'span',
  className,
}: {
  k?: string;
  raw?: string;
  children?: ReactNode;
  as?: 'span' | 'b' | 'p';
  className?: string;
}) {
  const { t } = useI18n();
  const tip = useTip(k);
  // `raw` is plain text that is not in the glossary (for example a computed sentence).
  if (raw && children) {
    return (
      <Tooltip>
        <TooltipTrigger render={<span className={`${className ?? ''} tip-t`.trim()} tabIndex={0} />}>{children}</TooltipTrigger>
        <TooltipContent>{raw}</TooltipContent>
      </Tooltip>
    );
  }
  if (!tip) {
    if (!children) return null;
    const Tag = as;
    return <Tag className={className}>{children}</Tag>;
  }
  const content = <TooltipContent dangerouslySetInnerHTML={{ __html: tip.html }} />;
  if (!children) {
    return (
      <span className={`tip-wrap ${className ?? ''}`.trim()}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                className="size-[18px] cursor-help rounded-full p-0 text-muted-foreground hover:bg-transparent hover:text-foreground [&_svg]:size-3.5"
                aria-label={`${t('t.info')}: ${tip.plain.split(/[:·]/)[0] ?? ''}`}
              />
            }
          >
            <Icon n="info" />
          </TooltipTrigger>
          {content}
        </Tooltip>
      </span>
    );
  }
  const El = as as ElementType;
  return (
    <Tooltip>
      <TooltipTrigger render={<El className={`${className ?? ''} tip-t`.trim()} tabIndex={0} />}>{children}</TooltipTrigger>
      {content}
    </Tooltip>
  );
}
