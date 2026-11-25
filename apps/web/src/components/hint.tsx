'use client';

import { useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { glossary } from '@/lib/glossary';
import type { Locale } from '@/lib/i18n';

function readLocale(): Locale {
  if (typeof document === 'undefined') return 'en';
  return document.documentElement.lang === 'vi' ? 'vi' : 'en';
}

export function Hint({ tip, children }: { tip: string; children: React.ReactNode }) {
  const [locale] = useState(readLocale);
  return (
    <Tooltip>
      <TooltipTrigger className="underline decoration-dotted underline-offset-2" aria-label="More info">
        {children}
      </TooltipTrigger>
      <TooltipContent>{glossary[tip]?.[locale] ?? tip}</TooltipContent>
    </Tooltip>
  );
}
