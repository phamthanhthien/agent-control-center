import type { ComponentProps, ReactNode } from 'react';
import { motion, type Transition, type Variants } from 'motion/react';
import { cn } from '@/lib/utils';

/*
 * Entrance motion of page sections, card grids and detail panels: a short fade and a 6px rise, ease-out, ~200ms. Only
 * opacity and transform animate, so nothing moves the layout. The root `<MotionConfig reducedMotion="user">` turns
 * the rise off under the OS reduced-motion setting (the fade stays, as motion does for opacity).
 */

/** Ease-out curve shared by every entrance (quick start, soft landing). */
export const EASE_OUT: Transition['ease'] = [0.22, 1, 0.36, 1];

/** One element fading in on mount; the custom value is its step in the page (40ms each). */
export const sectionVariants: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: (index: number = 0) => ({ opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE_OUT, delay: index * 0.04 } }),
};

/** A container whose `StaggerItem` children come in one after another. */
export const staggerVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.04, delayChildren: 0.02 } },
};

export const staggerItemVariants: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE_OUT } },
};

const TAGS = {
  div: motion.div,
  section: motion.section,
  article: motion.article,
  aside: motion.aside,
  header: motion.header,
  ul: motion.ul,
  ol: motion.ol,
  li: motion.li,
} as const;

type Tag = keyof typeof TAGS;

type MotionBoxProps = Omit<
  ComponentProps<'div'>,
  'onAnimationStart' | 'onDrag' | 'onDragStart' | 'onDragEnd' | 'onDragEnter' | 'onDragLeave' | 'onDragOver' | 'onDrop' | 'ref'
> & {
  as?: Tag;
  children?: ReactNode;
};

/**
 * A page section (or a detail panel) that fades in when it mounts. `index` delays it by 40ms per step, so the
 * sections of one page arrive top to bottom.
 */
export function SectionMotion({ as = 'div', index = 0, className, children, ...props }: MotionBoxProps & { index?: number }) {
  const Box = TAGS[as] as typeof motion.div;
  return (
    <Box data-slot="section-motion" initial="hidden" animate="show" variants={sectionVariants} custom={index} className={className} {...props}>
      {children}
    </Box>
  );
}

/** A grid or list whose `StaggerItem` children fade in one after another (KPI cards, card lists). */
export function Stagger({ as = 'div', className, children, ...props }: MotionBoxProps) {
  const Box = TAGS[as] as typeof motion.div;
  return (
    <Box data-slot="stagger" initial="hidden" animate="show" variants={staggerVariants} className={className} {...props}>
      {children}
    </Box>
  );
}

/** One child of `Stagger`. It takes its timing from the parent, so it must sit directly or deeper inside one. */
export function StaggerItem({ as = 'div', className, children, ...props }: MotionBoxProps) {
  const Box = TAGS[as] as typeof motion.div;
  return (
    <Box data-slot="stagger-item" variants={staggerItemVariants} className={cn(className)} {...props}>
      {children}
    </Box>
  );
}

/** Spring of the sliding tab underline and the sub-navigation pill. */
export const INDICATOR_SPRING: Transition = { type: 'spring', stiffness: 520, damping: 40, mass: 0.6 };

/**
 * The underline of the active `.tab`. Rendered inside the active tab only; tabs sharing one `layoutId` slide it from
 * the old tab to the new one. The tab needs `data-motion` (globals.css), which makes it the positioning box and drops
 * its static border.
 */
export function TabIndicator({ layoutId, className }: { layoutId: string; className?: string }) {
  return (
    <motion.span
      aria-hidden="true"
      layoutId={layoutId}
      transition={INDICATOR_SPRING}
      className={cn('pointer-events-none absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary', className)}
    />
  );
}

/** A filled pill behind the active item of a vertical list (the Library and Settings sub-navigation). */
export function NavPill({ layoutId, className }: { layoutId: string; className?: string }) {
  return (
    <motion.span
      aria-hidden="true"
      layoutId={layoutId}
      transition={INDICATOR_SPRING}
      className={cn('pointer-events-none absolute inset-0 -z-10 rounded-md bg-accent', className)}
    />
  );
}
