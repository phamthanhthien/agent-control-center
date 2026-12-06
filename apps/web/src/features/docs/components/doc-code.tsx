'use client';

import { useState } from 'react';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { DOCS_DICT } from '@/features/docs/dict';

/** A fenced code block: monospace, scrolls sideways, with a copy button. */
export function DocCode({ lang, text }: { lang: string; text: string }) {
  const locale = useLocale();
  const [done, setDone] = useState(false);
  return (
    <div className="group/code relative my-3 rounded-lg border bg-muted/50">
      {lang ? <span className="lbl absolute top-2 left-3 select-none">{lang}</span> : null}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="absolute top-1.5 right-1.5 opacity-0 transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100"
        aria-label={pick(DOCS_DICT.copy, locale)}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1200);
          });
        }}
      >
        {done ? <CheckIcon /> : <CopyIcon />}
      </Button>
      <pre className={`overflow-x-auto px-3 pb-3 text-[13px] leading-relaxed ${lang ? 'pt-7' : 'pt-3'}`}>
        <code className="mono">{text}</code>
      </pre>
    </div>
  );
}
