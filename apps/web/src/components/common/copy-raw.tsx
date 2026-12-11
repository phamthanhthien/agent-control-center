'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { MorphStateIcon } from '@/components/common/morph-state-icon';
import { useRedact } from '@/components/common/redact';

/** Copies `text` as the agent wrote it (Markdown marks included). Names are still masked while "Redact names" is on. */
export function CopyRaw({ text, label, copiedLabel, title }: { text: string; label: string; copiedLabel: string; title?: string }) {
  const [copied, setCopied] = useState(false);
  const redact = useRedact();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const copy = () => {
    void navigator.clipboard?.writeText(redact(text)).then(() => {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <Button type="button" variant="ghost" size="xs" onClick={copy} title={title} data-copy-raw>
      <MorphStateIcon off="copy" on="check" state={copied} />
      {copied ? copiedLabel : label}
    </Button>
  );
}
