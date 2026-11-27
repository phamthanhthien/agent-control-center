import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

/**
 * Badge variants map legacy ACC chip/tag CSS:
 * - status (`synced`…`primary`) ≈ `.chip.st-*`
 * - `tag` / `tagOn` ≈ `.tag` / `.tag-on`
 * - `mode` ≈ `.mode`
 * - `device` sizes ≈ `.dv` / `.dv-on` / `.dv-off`
 */
const badgeVariants = cva(
  "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden border font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-3",
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground [a]:hover:bg-primary/80',
        secondary: 'border-transparent bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80',
        destructive:
          'border-transparent bg-destructive/10 text-destructive focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20',
        outline: 'border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground',
        ghost: 'border-transparent hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50',
        link: 'border-transparent text-primary underline-offset-4 hover:underline',
        /** Legacy `.chip.st-synced` */
        synced: 'border-synced/30 bg-synced/12 text-synced',
        /** Legacy `.chip.st-drift` */
        drift: 'border-drift/30 bg-drift/12 text-drift',
        /** Legacy `.chip.st-error` */
        error: 'border-error/30 bg-error/12 text-error',
        /** Legacy `.chip.st-disabled` */
        disabled: 'border-disabled/30 bg-disabled/12 text-disabled',
        /** Legacy `.chip.st-running` */
        running: 'border-running/30 bg-running/12 text-running',
        /** Legacy `.chip.st-primary` */
        primary: 'border-primary/30 bg-primary/12 text-primary',
        /** Legacy `.tag` */
        tag: 'border-border bg-muted text-muted-foreground',
        /** Legacy `.tag-on` */
        tagOn: 'border-primary/30 bg-primary/10 text-primary',
        /** Legacy `.mode` */
        mode: 'border-primary/30 bg-primary/10 text-primary',
        /** Legacy `.dv-on` */
        deviceOn: 'border-transparent bg-primary/15 text-primary',
        /** Legacy `.dv-off` */
        deviceOff: 'border-dashed border-border bg-transparent text-muted-foreground',
      },
      size: {
        /** Legacy `.chip` (pill) */
        default: 'h-5 rounded-full px-2 py-0.5 text-xs',
        /** Legacy `.tag` / `.mode` */
        sm: 'h-auto rounded-sm px-1.5 py-0.5 text-[11px]',
        /** Legacy `.dv` square letter */
        device: 'size-5 rounded-sm p-0 text-[10px] font-semibold',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

function Badge({ className, variant = 'default', size = 'default', render, ...props }: useRender.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: 'span',
    props: mergeProps<'span'>(
      {
        className: cn(badgeVariants({ variant, size }), className),
      },
      props
    ),
    render,
    state: {
      slot: 'badge',
      variant,
      size,
    },
  });
}

export { Badge, badgeVariants };
export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>;
export type BadgeSize = NonNullable<VariantProps<typeof badgeVariants>['size']>;
