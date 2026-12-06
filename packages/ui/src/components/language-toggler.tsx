'use client';

import * as React from 'react';
import { useMotionTokens, useShouldReduceMotion } from '@animate-ui/react/utils/motion';
import { LanguagesIcon } from 'lucide-react';

import { WIPE_DURATION, WIPE_STYLE, wipeTransition, type WipeDirection } from '../lib/view-transition-wipe';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

/** Returns a function that runs an update inside the page wipe, honouring reduced motion and the motion tempo. */
export function useWipe(direction: WipeDirection = 'ltr') {
  const reduce = useShouldReduceMotion();
  const tempo = useMotionTokens().tempo;
  return React.useCallback(
    (update: () => void | Promise<void>) => wipeTransition(update, { direction, reduce, duration: WIPE_DURATION * tempo }),
    [direction, reduce, tempo]
  );
}

export type LanguageLabels<L extends string> = { language: string } & Record<L, string>;

export type LanguageTogglerProps<L extends string> = {
  /** The current language and the full list, in cycling order. */
  locale: L;
  locales: readonly L[];
  /** Switches the language. May return a promise: the wipe reveals the new page only after it settles. */
  onChange: (next: L) => void | Promise<void>;
  /** `language` is the tooltip and aria prefix; each locale maps to its own name, written in that language. */
  labels: LanguageLabels<L>;
  className?: string;
  /** Show the current language's name next to the icon. */
  showLabel?: boolean;
  /** Extra props for the button, for example `data-sidebar="menu-button"` to join a sidebar's shared highlight. */
  buttonProps?: React.ComponentProps<'button'>;
  side?: 'top' | 'right' | 'bottom' | 'left';
  direction?: WipeDirection;
};

/** An icon button that cycles the languages with the same page wipe as the theme toggler. */
export function LanguageToggler<L extends string>({
  locale,
  locales,
  onChange,
  labels,
  className,
  showLabel = false,
  buttonProps,
  side = 'right',
  direction = 'ltr',
}: LanguageTogglerProps<L>) {
  const wipe = useWipe(direction);
  const busy = React.useRef(false);
  const next = locales[(locales.indexOf(locale) + 1) % locales.length] ?? locale;
  const click = () => {
    if (busy.current) return;
    busy.current = true;
    void wipe(() => onChange(next)).finally(() => {
      busy.current = false;
    });
  };
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              data-slot="language-toggler"
              data-locale={locale}
              aria-label={`${labels.language}: ${labels[locale]}`}
              {...buttonProps}
              onClick={click}
              className={
                className ??
                'flex h-8 items-center gap-2 rounded-md px-2 text-[13px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0'
              }
            />
          }
        >
          <LanguagesIcon aria-hidden />
          {showLabel ? <span className="truncate">{labels[locale]}</span> : null}
        </TooltipTrigger>
        <TooltipContent side={side}>
          {labels.language}: {labels[locale]} → {labels[next]}
        </TooltipContent>
      </Tooltip>
      <style>{WIPE_STYLE}</style>
    </>
  );
}
