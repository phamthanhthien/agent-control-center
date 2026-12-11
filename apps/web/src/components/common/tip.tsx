'use client';

import { Button } from '@acc/ui/components/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@acc/ui/components/tooltip';
import { GL } from '@/lib/i18n/shell-dict';
import { useLocale } from '@/lib/prefs';
import { useT } from '@/lib/i18n/use-i18n';
import { Icon } from './icon';
import { stripTags } from './tip-text';

function useTip(k?: string, raw?: string) {
  const lang = useLocale();
  if (raw !== undefined) return { html: escapeHtml(raw), plain: raw };
  const entry = k ? GL[`tip.${k}`] : undefined;
  const html = entry ? (entry[lang] ?? entry.en) : '';
  return { html, plain: stripTags(html) };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
}

/**
 * Tooltip from the glossary (shell.js `tips()`).
 * - No children: renders the ⓘ button (`<span data-tip="k"></span>`).
 * - With children: the element itself is the trigger (`<span class="chip" data-tip="k">…</span>`).
 * `raw` = literal text (`data-tip-raw`).
 */
export function Tip({
  k,
  raw,
  children,
  as = 'span',
  className,
  href,
}: {
  k?: string;
  raw?: string;
  children?: React.ReactNode;
  as?: 'span' | 'a' | 'button' | 'p' | 'b' | 'code' | 'td' | 'div';
  className?: string;
  href?: string;
}) {
  const t = useT();
  const tip = useTip(k, raw);
  if (!tip.html) {
    if (!children) return null;
    const As = as;
    return (
      <As className={className} href={href}>
        {children}
      </As>
    );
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
                aria-label={`${t('info')}: ${tip.plain.split(/[:·]/)[0] ?? ''}`}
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
  const focusable = as === 'a' || as === 'button';
  const El = as as unknown as React.ElementType;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <El href={href} className={`${className ?? ''} tip-t`.trim()} tabIndex={focusable ? undefined : 0} {...(as === 'button' ? { type: 'button' } : {})} />
        }
      >
        {children}
      </TooltipTrigger>
      {content}
    </Tooltip>
  );
}

/**
 * A button that is its own tooltip trigger. Use it instead of a `Tip` inside a `Button`: the extra span a `Tip` adds
 * sits inside the button's flex row and pushes the icon and label off-centre. Extra props (a dialog trigger passes its
 * handlers and ref this way) land on the button.
 */
export function TipButton({ k, raw, children, ...props }: { k?: string; raw?: string } & React.ComponentProps<typeof Button>) {
  const tip = useTip(k, raw);
  if (!tip.html) return <Button {...props}>{children}</Button>;
  return (
    <Tooltip>
      <TooltipTrigger render={<Button {...props} />}>{children}</TooltipTrigger>
      <TooltipContent dangerouslySetInnerHTML={{ __html: tip.html }} />
    </Tooltip>
  );
}
