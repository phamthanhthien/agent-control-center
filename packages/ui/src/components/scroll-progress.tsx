'use client';

import * as React from 'react';
import { motion, useMotionValue, useSpring, type SpringOptions } from 'motion/react';
import { useShouldReduceMotion } from '@animate-ui/react/utils/motion';
import { cn } from 'cn';

const SPRING: SpringOptions = { stiffness: 250, damping: 40, bounce: 0 };

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return null;
}

type ScrollProgressProps = Omit<React.ComponentProps<'div'>, 'children'> & {
  /** When this changes (a new page) the bar jumps to the new position instead of springing from the old one. */
  resetKey?: React.Key;
};

/**
 * A thin bar that fills as the nearest scrolling ancestor scrolls (the animate-ui Scroll Progress primitive: a spring
 * on the scroll progress, scaled on X). It sits in the flow with no height of its own, sticks to the top of the
 * scroller and is drawn over its first pixels. Without motion (reduced motion) it follows the scroll exactly.
 */
function ScrollProgress({ className, resetKey, ...props }: ScrollProgressProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const reduce = useShouldReduceMotion();
  const progress = useMotionValue(0);
  const spring = useSpring(progress, SPRING);

  React.useEffect(() => {
    const host = ref.current;
    const scroller = host ? scrollerOf(host) : null;
    if (!scroller) return;
    const read = () => {
      const range = scroller.scrollHeight - scroller.clientHeight;
      return range > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / range)) : 0;
    };
    const update = () => progress.set(read());
    // A new page starts at 0 (or wherever the scroller is) without springing from the previous page.
    progress.set(read());
    spring.jump(progress.get());
    scroller.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => {
      scroller.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [progress, spring, resetKey]);

  return (
    <div ref={ref} data-slot="scroll-progress-sticky" aria-hidden className={cn('pointer-events-none sticky top-0 z-30 h-0', className)} {...props}>
      <motion.div
        data-slot="scroll-progress"
        className="absolute inset-x-0 top-0 h-0.5 origin-left bg-primary"
        style={{ scaleX: reduce ? progress : spring }}
      />
    </div>
  );
}

export { ScrollProgress, type ScrollProgressProps };
