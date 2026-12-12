import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@acc/ui/lib/utils';

/** The rounded box of a user message, after AI Elements' Bubble. `muted` is the default and reads well in light and dark themes. */
export const bubbleVariants = cva('min-w-0 max-w-full rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed break-words', {
  variants: {
    variant: {
      muted: 'bg-muted text-foreground dark:bg-muted/70',
      primary: 'bg-primary text-primary-foreground',
      outline: 'border bg-background text-foreground',
    },
  },
  defaultVariants: { variant: 'muted' },
});

export function Bubble({ variant, className, ...props }: ComponentProps<'div'> & VariantProps<typeof bubbleVariants>) {
  return (
    <div
      data-slot="bubble"
      data-variant={variant ?? 'muted'}
      className={cn(bubbleVariants({ variant }), 'group-data-[from=user]/message:rounded-br-md', className)}
      {...props}
    />
  );
}

/** The text inside a bubble: line breaks kept, long prompts scroll inside the bubble instead of stretching the thread. */
export function BubbleContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="bubble-content" className={cn('max-h-80 scrollbar-thin overflow-y-auto whitespace-pre-wrap', className)} {...props} />;
}
