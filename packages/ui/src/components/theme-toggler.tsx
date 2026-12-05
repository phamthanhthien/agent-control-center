'use client';

import * as React from 'react';
import {
  ThemeToggler as ThemeTogglerPrimitive,
  type Resolved,
  type ThemeSelection,
  type ThemeTogglerProps as ThemeTogglerPrimitiveProps,
} from '@animate-ui/react/primitives/effects/theme-toggler';
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react';

import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

/**
 * Light / dark / system switch on `@animate-ui/react/primitives/effects/theme-toggler`: a clip-path wipe through the View
 * Transitions API, and an instant swap where that is missing or the user prefers reduced motion. The primitive hands the
 * render function `effective: 'system'` on the server and before mount, so the markup matches on hydration.
 * The theme state itself (next-themes in the app) comes in through props.
 */
export type { Resolved, ThemeSelection };
export const THEME_ORDER: readonly ThemeSelection[] = ['light', 'dark', 'system'];

/** The theme a click on the cycling button selects next. */
export function nextTheme(current: ThemeSelection): ThemeSelection {
  return THEME_ORDER[(THEME_ORDER.indexOf(current) + 1) % THEME_ORDER.length] ?? 'light';
}

export function ThemeIcon({ theme, className }: { theme: ThemeSelection; className?: string }) {
  const Icon = theme === 'light' ? SunIcon : theme === 'dark' ? MoonIcon : MonitorIcon;
  return <Icon className={className} aria-hidden />;
}

export type ThemeLabels = { theme: string; light: string; dark: string; system: string };

export type ThemeTogglerProps = Omit<ThemeTogglerPrimitiveProps, 'children'> & {
  labels: ThemeLabels;
  className?: string;
  /** Show the current theme's name next to the icon. */
  showLabel?: boolean;
  /** Extra props for the button, for example `data-sidebar="menu-button"` to join a sidebar's shared highlight. */
  buttonProps?: React.ComponentProps<'button'>;
  /** Where the tooltip opens. */
  side?: 'top' | 'right' | 'bottom' | 'left';
};

/** An icon button that cycles light, dark and system, with a tooltip naming the current theme. */
export function ThemeToggler({ labels, className, showLabel = false, buttonProps, side = 'right', direction = 'ltr', ...props }: ThemeTogglerProps) {
  return (
    <ThemeTogglerPrimitive direction={direction} {...props}>
      {({ effective, toggleTheme }) => {
        const next = nextTheme(effective);
        return (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-slot="theme-toggler"
                  data-theme-pref={effective}
                  aria-label={`${labels.theme}: ${labels[effective]}`}
                  {...buttonProps}
                  onClick={() => void toggleTheme(next)}
                  className={
                    className ??
                    'flex h-8 items-center gap-2 rounded-md px-2 text-[13px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0'
                  }
                />
              }
            >
              <ThemeIcon theme={effective} />
              {showLabel ? <span className="truncate">{labels[effective]}</span> : null}
            </TooltipTrigger>
            <TooltipContent side={side}>
              {labels.theme}: {labels[effective]} → {labels[next]}
            </TooltipContent>
          </Tooltip>
        );
      }}
    </ThemeTogglerPrimitive>
  );
}
