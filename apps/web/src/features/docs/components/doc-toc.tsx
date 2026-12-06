'use client';

import { useEffect, useState } from 'react';
import { cn } from '@acc/ui/lib/utils';
import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { DOCS_DICT } from '@/features/docs/dict';
import type { DocHeading } from '@/features/docs/lib/markdown';

/** Headings of the open page, with the one in view marked. */
export function DocToc({ headings }: { headings: DocHeading[] }) {
  const locale = useLocale();
  const [active, setActive] = useState('');
  useEffect(() => {
    const targets = headings.map((h) => document.getElementById(h.id)).filter((el): el is HTMLElement => el !== null);
    if (targets.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '0px 0px -70% 0px' }
    );
    for (const el of targets) observer.observe(el);
    return () => observer.disconnect();
  }, [headings]);
  const items = headings.filter((h) => h.level === 2 || h.level === 3);
  if (items.length === 0) return null;
  return (
    <nav aria-label={pick(DOCS_DICT.on_page, locale)} className="sticky top-6 max-h-[calc(100svh-6rem)] overflow-y-auto pb-6">
      <p className="lbl pb-2">{pick(DOCS_DICT.on_page, locale)}</p>
      <ul className="space-y-0.5 border-l text-[13px]">
        {items.map((h) => (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              aria-current={active === h.id ? 'location' : undefined}
              className={cn(
                '-ml-px block border-l border-transparent py-0.5 pr-2 text-muted-foreground hover:text-foreground aria-[current=location]:border-primary aria-[current=location]:font-medium aria-[current=location]:text-foreground',
                h.level === 3 ? 'pl-6' : 'pl-3'
              )}
            >
              {h.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
