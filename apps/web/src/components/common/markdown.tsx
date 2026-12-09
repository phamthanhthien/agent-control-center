'use client';

import { lazy, Suspense } from 'react';
import { cn } from '@acc/ui/lib/utils';
import { useRedact } from '@/components/common/redact';

// Markdown parser, sanitizer and highlighter load on first use, so pages without an agent reply do not pay for them.
const MarkdownBody = lazy(() => import('./markdown-body').then((m) => ({ default: m.MarkdownBody })));

/**
 * Agent text as GitHub-flavored Markdown (tables, lists, task lists, fenced code with a copy button, links).
 * Works on half-written text. While the module loads, the raw text shows in the same box, so nothing jumps.
 */
export function Markdown({ text, streaming = false, className }: { text: string; streaming?: boolean; className?: string }) {
  const redact = useRedact();
  const shown = redact(text);
  return (
    <div className={cn('acc-md max-w-full min-w-0 text-[13px] leading-relaxed break-words', className)} data-markdown>
      <Suspense fallback={<p className="whitespace-pre-wrap">{shown}</p>}>
        <MarkdownBody text={shown} streaming={streaming} />
      </Suspense>
    </div>
  );
}
