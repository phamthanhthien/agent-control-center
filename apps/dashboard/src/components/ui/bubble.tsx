import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/* The rounded box of a user message, after AI Elements' Bubble (apps/web components/ui/bubble.tsx). */

const VARIANTS = {
  muted: 'bg-muted text-foreground dark:bg-muted/70',
  primary: 'bg-primary text-primary-foreground',
  outline: 'border bg-background text-foreground',
} as const;

export type BubbleVariant = keyof typeof VARIANTS;

export function Bubble({ variant = 'muted', className, ...props }: ComponentProps<'div'> & { variant?: BubbleVariant }) {
  return (
    <div
      data-slot="bubble"
      data-variant={variant}
      className={cn(
        'max-w-full min-w-0 rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed break-words',
        VARIANTS[variant],
        'group-data-[from=user]/message:rounded-br-md',
        className
      )}
      {...props}
    />
  );
}

/** The text inside a bubble: line breaks kept; a long prompt scrolls inside the bubble instead of stretching the thread. */
export function BubbleContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="bubble-content" className={cn('max-h-80 scrollbar-thin overflow-y-auto whitespace-pre-wrap', className)} {...props} />;
}
