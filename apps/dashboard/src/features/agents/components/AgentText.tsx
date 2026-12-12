import { useMemo, useState } from 'react';
import { MorphIcon } from '@/components/common/MorphIcon';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { splitFences } from '../lib/thread';

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/60" data-code-block={lang || undefined}>
      <div className="flex items-center justify-between border-b px-3 py-1 text-[11px] text-muted-foreground">
        <span className="mono">{lang || 'text'}</span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={t('t.copy')}
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => {
              setDone(true);
              setTimeout(() => setDone(false), 1200);
            });
          }}
        >
          <MorphIcon n={done ? 'check' : 'copy'} />
        </Button>
      </div>
      <pre className="mono max-h-96 overflow-auto px-3 py-2 text-xs leading-relaxed">
        <code>
          <R>{text}</R>
        </code>
      </pre>
    </div>
  );
}

/**
 * Agent text: paragraphs wrap and keep their line breaks; fenced code keeps its layout in a scrolling box with a copy button.
 * The text was redacted when it was recorded; workspace names are masked here when "Redact names" is on.
 */
export function AgentText({ text, className }: { text: string; className?: string }) {
  const parts = useMemo(() => splitFences(text), [text]);
  return (
    <div className={cn('max-w-full min-w-0 space-y-2 text-[13px] leading-relaxed break-words', className)} data-agent-text>
      {parts.map((part, i) =>
        part.kind === 'code' ? (
          <CodeBlock key={i} lang={part.lang} text={part.text} />
        ) : (
          <p key={i} className="whitespace-pre-wrap">
            <R>{part.text}</R>
          </p>
        )
      )}
    </div>
  );
}
