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
  /** Selector of an element whose right edge is where the bar starts (default: the scroller's left edge). */
  startAfter?: string;
};

/**
 * A thin bar that fills as the nearest scrolling ancestor scrolls (the animate-ui Scroll Progress primitive: a spring
 * on the scroll progress, scaled on X). It is fixed to the bottom edge of the scroller, from `startAfter` (or the
 * scroller's left edge) to the scroller's right edge, drawn over the last pixels. Without motion (reduced motion) it
 * follows the scroll exactly.
 */
function ScrollProgress({ className, resetKey, startAfter, style, ...props }: ScrollProgressProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const reduce = useShouldReduceMotion();
  const progress = useMotionValue(0);
  const spring = useSpring(progress, SPRING);

  React.useEffect(() => {
    const host = ref.current;
    const scroller = host ? scrollerOf(host) : null;
    if (!host || !scroller) return;
    const read = () => {
      const range = scroller.scrollHeight - scroller.clientHeight;
      return range > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / range)) : 0;
    };
    const observer = new ResizeObserver(() => {
      update();
      settle();
    });
    let observed: Element | null = null;
    const place = () => {
      const box = scroller.getBoundingClientRect();
      const anchor = startAfter ? document.querySelector(startAfter) : null;
      // The anchor can be replaced (a Suspense fallback swapped for the real navigation) and animates its width.
      if (anchor && anchor !== observed) {
        if (observed) observer.unobserve(observed);
        observer.observe(anchor);
        observed = anchor;
      }
      const start = anchor?.getBoundingClientRect().right;
      const left = Math.max(box.left, start ?? box.left);
      host.style.left = `${left}px`;
      host.style.width = `${Math.max(0, box.right - (scroller.offsetWidth - scroller.clientWidth) - left)}px`;
      host.style.bottom = `${window.innerHeight - box.bottom}px`;
    };
    function update() {
      progress.set(read());
      place();
    }
    // A new page starts at 0 (or wherever the scroller is) without springing from the previous page.
    progress.set(read());
    spring.jump(progress.get());
    scroller.addEventListener('scroll', update, { passive: true });
    // The sidebar and the sub-nav animate their width without resizing the scroller, so after any layout change the
    // bar follows them frame by frame until they settle.
    let frame = 0;
    const settle = () => {
      cancelAnimationFrame(frame);
      const until = performance.now() + 450;
      const step = () => {
        place();
        if (performance.now() < until) frame = requestAnimationFrame(step);
      };
      step();
    };
    const mutations = new MutationObserver(settle);
    mutations.observe(scroller, { childList: true, subtree: true });
    observer.observe(scroller);
    settle();
    window.addEventListener('resize', update);
    document.addEventListener('transitionrun', settle, true);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => {
      scroller.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('transitionrun', settle, true);
      cancelAnimationFrame(frame);
      observer.disconnect();
      mutations.disconnect();
    };
  }, [progress, spring, resetKey, startAfter]);

  return (
    <div
      ref={ref}
      data-slot="scroll-progress-host"
      aria-hidden
      className={cn('pointer-events-none fixed z-30 h-0', className)}
      // Hidden until the first measurement so it never flashes at the wrong place.
      style={{ left: 0, width: 0, bottom: 0, ...style }}
      {...props}
    >
      <motion.div
        data-slot="scroll-progress"
        className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-primary"
        style={{ scaleX: reduce ? progress : spring }}
      />
    </div>
  );
}

export { ScrollProgress, type ScrollProgressProps };
