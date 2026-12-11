'use client';

import { useLayoutEffect, type RefObject } from 'react';

/** Makes a text area as tall as its text; the CSS `max-height` of the element caps it and the area scrolls past that. */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [ref, value]);
}
