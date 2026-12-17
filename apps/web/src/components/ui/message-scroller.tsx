'use client';

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ArrowDownIcon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { cn } from '@acc/ui/lib/utils';

/**
 * A chat thread that scrolls: AI Elements' Message Scroller on ACC's own primitives. The viewport sticks to the live edge while the
 * reader is there, stops when they scroll up, and offers a button back down. A new item marked `scrollAnchor` (a user turn) scrolls
 * to the top of the view, so the answer streams in under the question.
 */

/** Pixels from the bottom that still count as "at the live edge". */
export const LIVE_EDGE_SLACK = 16;

export function isNearBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }, slack = LIVE_EDGE_SLACK): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= slack;
}

interface MessageScrollerContextValue {
  /** True while the viewport shows the live edge. */
  atBottom: boolean;
  autoScroll: boolean;
  scrollToBottom: (smooth?: boolean) => void;
  /** @internal Callback ref of the viewport. */
  setViewport: (el: HTMLDivElement | null) => void;
  /** @internal Reads the scroll position after the reader scrolled. */
  sync: () => void;
  /** @internal Opens at the live edge and follows the content while it grows. Returns the cleanup. */
  watch: (content: HTMLElement) => () => void;
  /** @internal Scrolls a newly arrived anchor item to the top, when auto-scroll is on. */
  anchor: (item: HTMLElement) => void;
}

const MessageScrollerContext = createContext<MessageScrollerContextValue | null>(null);

export function useMessageScroller(): MessageScrollerContextValue {
  const ctx = useContext(MessageScrollerContext);
  if (!ctx) throw new Error('useMessageScroller must be used inside a MessageScrollerProvider');
  return ctx;
}

function behavior(smooth: boolean): ScrollBehavior {
  if (!smooth || typeof window === 'undefined') return 'auto';
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

export function MessageScrollerProvider({ autoScroll = true, children }: { autoScroll?: boolean; children: ReactNode }) {
  const viewport = useRef<HTMLDivElement | null>(null);
  // True while the view should follow the live edge.
  const stick = useRef(true);
  // False during the first render, so the items already there do not anchor.
  const ready = useRef(false);
  const follow = useRef(autoScroll);
  const [atBottom, setAtBottom] = useState(true);
  useEffect(() => {
    follow.current = autoScroll;
  }, [autoScroll]);

  const setViewport = useCallback((el: HTMLDivElement | null) => {
    viewport.current = el;
  }, []);

  const sync = useCallback(() => {
    const el = viewport.current;
    if (!el) return;
    const near = isNearBottom(el);
    stick.current = near;
    setAtBottom(near);
  }, []);

  const scrollToBottom = useCallback((smooth = true) => {
    const el = viewport.current;
    if (!el) return;
    stick.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: behavior(smooth) });
  }, []);

  const watch = useCallback(
    (content: HTMLElement) => {
      scrollToBottom(false);
      ready.current = true;
      const el = viewport.current;
      if (!el || typeof ResizeObserver === 'undefined') {
        return () => {
          ready.current = false;
        };
      }
      const observer = new ResizeObserver(() => {
        if (follow.current && stick.current) el.scrollTop = el.scrollHeight;
        else sync();
      });
      observer.observe(content);
      observer.observe(el);
      return () => {
        observer.disconnect();
        ready.current = false;
      };
    },
    [scrollToBottom, sync]
  );

  const anchor = useCallback((item: HTMLElement) => {
    const el = viewport.current;
    if (!el || !ready.current || !follow.current) return;
    // Let go of the live edge first, or the resize of the new content pulls the view back down.
    stick.current = false;
    const top = item.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 8;
    el.scrollTo({ top: Math.max(0, top), behavior: behavior(true) });
  }, []);

  const value = useMemo<MessageScrollerContextValue>(
    () => ({ atBottom, autoScroll, scrollToBottom, setViewport, sync, watch, anchor }),
    [atBottom, autoScroll, scrollToBottom, setViewport, sync, watch, anchor]
  );
  return <MessageScrollerContext.Provider value={value}>{children}</MessageScrollerContext.Provider>;
}

/** The frame: the viewport fills it and the jump button floats over it. */
export function MessageScroller({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="message-scroller" className={cn('relative flex min-h-0 flex-1 flex-col', className)} {...props} />;
}

/** The scroll area. */
export function MessageScrollerViewport({ className, onScroll, ...props }: ComponentProps<'div'>) {
  const { setViewport, sync } = useMessageScroller();
  return (
    <div
      ref={setViewport}
      data-slot="message-scroller-viewport"
      role="log"
      tabIndex={0}
      className={cn(
        'min-h-0 flex-1 scrollbar-thin overflow-y-auto overscroll-contain focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className
      )}
      onScroll={(event) => {
        sync();
        onScroll?.(event);
      }}
      {...props}
    />
  );
}

/** The column of messages. It opens at the live edge and keeps there while it grows, if the reader is there. */
export function MessageScrollerContent({ className, ...props }: ComponentProps<'div'>) {
  const { watch } = useMessageScroller();
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (content.current ? watch(content.current) : undefined), [watch]);
  return <div ref={content} data-slot="message-scroller-content" className={cn('flex flex-col gap-4', className)} {...props} />;
}

/** One message. `scrollAnchor` marks a user turn: when one arrives, the view scrolls it to the top. */
export function MessageScrollerItem({ scrollAnchor = false, className, ...props }: ComponentProps<'div'> & { scrollAnchor?: boolean }) {
  const { anchor } = useMessageScroller();
  const item = useRef<HTMLDivElement>(null);
  // Anchoring happens once, when the item mounts; items there at the first render keep the view at the live edge.
  const first = useRef(scrollAnchor);
  useLayoutEffect(() => {
    if (first.current && item.current) anchor(item.current);
  }, [anchor]);
  return <div ref={item} data-slot="message-scroller-item" data-scroll-anchor={scrollAnchor || undefined} className={cn('min-w-0', className)} {...props} />;
}

/** Floats over the bottom of the thread while the reader is scrolled up, and goes back to the live edge. */
export function MessageScrollerButton({ className, children, onClick, ...props }: ComponentProps<typeof Button>) {
  const { atBottom, scrollToBottom } = useMessageScroller();
  if (atBottom) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size={children ? 'sm' : 'icon-sm'}
      data-slot="message-scroller-button"
      className={cn('absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-background/95 shadow-md backdrop-blur', className)}
      onClick={(event) => {
        scrollToBottom(true);
        onClick?.(event);
      }}
      {...props}
    >
      <ArrowDownIcon />
      {children}
    </Button>
  );
}
