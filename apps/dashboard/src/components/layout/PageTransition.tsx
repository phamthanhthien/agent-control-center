import type { ComponentProps, Key } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { usePathname } from '@/hooks/useAppRouter';
import { EASE_OUT } from '@/components/common/SectionMotion';

/** `fade` is the only effect; the name stays so callers ported from apps/web keep their props. */
type PageTransitionEffect = 'fade';

type PageTransitionProps = Omit<ComponentProps<'div'>, 'onAnimationStart' | 'onDrag' | 'onDragStart' | 'onDragEnd' | 'ref'> & {
  effect?: PageTransitionEffect;
  /** What starts a new transition. Defaults to the pathname; the shell passes the section so a sub-navigation stays. */
  pageKey?: Key;
};

/**
 * The route frame: a new key (the pathname) mounts a new frame that fades in and rises 4px in 200ms. It is enter-only
 * on purpose: the router's outlet already renders the next route, so an exit animation would fade the new page out
 * and in again. Only opacity and transform animate, so the page never shifts. Under the OS reduced-motion setting the
 * frame appears at once.
 *
 * apps/web runs this on React view transitions (`motion/react-animate-view`), which need navigations inside
 * `startTransition`; TanStack Router does not start them that way, so the dashboard uses a plain motion frame.
 */
function PageTransition({ effect, pageKey, className, children, ...props }: PageTransitionProps) {
  void effect;
  const pathname = usePathname();
  const reduce = useReducedMotion();
  return (
    <motion.div
      key={pageKey ?? pathname}
      data-slot="page-transition"
      initial={reduce ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: EASE_OUT }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

export { PageTransition, type PageTransitionProps, type PageTransitionEffect };
