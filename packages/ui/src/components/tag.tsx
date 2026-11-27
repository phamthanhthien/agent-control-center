import type { useRender } from '@base-ui/react/use-render';
import type { VariantProps } from 'class-variance-authority';
import { Badge, badgeVariants } from './badge';

type TagProps = Omit<useRender.ComponentProps<'span'> & VariantProps<typeof badgeVariants>, 'variant' | 'size'> & {
  /** Legacy `.tag-on` when true. */
  active?: boolean;
};

/** Generic muted label; maps legacy `.tag` / `.tag-on`. */
function Tag({ active = false, className, ...props }: TagProps) {
  return <Badge variant={active ? 'tagOn' : 'tag'} size="sm" className={className} {...props} />;
}

export { Tag };
