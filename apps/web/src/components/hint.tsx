'use client';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { glossary } from '@/lib/glossary';
import { useLocale } from '@/lib/prefs';

export function Hint({ tip, children }: { tip: string; children: React.ReactNode }) {
  const locale = useLocale();
  return (
    <Tooltip>
      <TooltipTrigger render={<span />} className="underline decoration-dotted underline-offset-2" aria-label="More info">
        {children}
      </TooltipTrigger>
      <TooltipContent>{glossary[tip]?.[locale] ?? tip}</TooltipContent>
    </Tooltip>
  );
}
