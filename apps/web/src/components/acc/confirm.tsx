'use client';

import { useState, useTransition } from 'react';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from '@acc/ui/components/alert-dialog';
import { CONFIRM, type ConfirmKey } from '@/lib/shell-dict';
import type { ActionResult } from '@/lib/actions';
import { useLocale } from '@/lib/prefs';
import { useT } from './i18n';
import { Icon } from './icon';

/** Replace the sample repo name in confirm copy (shell.js `confirmMarkup` does this for syncRepo). */
function sub(text: string, repo?: string) {
  return repo ? text.split('example-repo').join(repo) : text;
}

/** Body of the confirm dialog (shell.js `confirmMarkup`). Also used statically on states.html. */
export function ConfirmBody({
  k,
  repo,
  cli,
  onCancel,
  onOk,
  pending,
  Title = 'h2',
  Desc = 'p',
}: {
  k: ConfirmKey;
  repo?: string;
  cli?: string;
  onCancel?: () => void;
  onOk?: () => void;
  pending?: boolean;
  Title?: React.ElementType;
  Desc?: React.ElementType;
}) {
  const lang = useLocale();
  const t = useT();
  const c = CONFIRM[k];
  const s = c[lang] ?? c.en;
  const command = cli ?? sub(c.cli, repo);
  return (
    <div className="w-[min(30rem,92vw)]">
      <div className="space-y-3 p-5">
        <div className="flex items-start gap-3">
          <span className={`grid size-8 shrink-0 place-items-center rounded-full ${c.danger ? 'bg-error/15 text-error' : 'bg-primary/15 text-primary'}`}>
            <Icon n={c.danger ? 'alert' : 'refresh'} />
          </span>
          <div>
            <Title className="text-[15px] font-semibold">{sub(s[0], repo)}</Title>
            <Desc className="mt-1 text-[13px] text-muted-foreground">{sub(s[1], repo)}</Desc>
          </div>
        </div>
        <div>
          <p className="lbl mb-1">{t('cli_equiv')}</p>
          <div className="flex items-center gap-2 rounded-md border bg-muted px-3 py-2">
            <code className="mono flex-1 truncate text-xs">{command}</code>
            <CopyButton text={command} />
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t bg-muted/40 px-5 py-3">
        <button type="button" className="btn" onClick={onCancel}>
          {t('cancel')}
        </button>
        <button type="button" className={`btn ${c.danger ? 'btn-d' : 'btn-p'}`} onClick={onOk} disabled={pending}>
          {sub(s[2], repo)}
        </button>
      </div>
    </div>
  );
}

export function CopyButton({ text, className = 'btn btn-g h-6 px-1.5' }: { text: string; className?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      aria-label={t('copy')}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      <Icon n={done ? 'tick' : 'copy'} />
    </button>
  );
}

/**
 * Write action with confirmation (`data-confirm`). `trigger` is the button element; `action` is an optional server action
 * run on OK. Without `action` the dialog only shows the CLI equivalent (Phase 1 read-only copy).
 */
export function Confirm({
  k,
  repo,
  cli,
  action,
  onOk,
  trigger,
}: {
  k: ConfirmKey;
  repo?: string;
  cli?: string;
  action?: () => Promise<ActionResult>;
  onOk?: () => void;
  trigger: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger render={trigger} />
        <AlertDialogContent className="w-auto max-w-none gap-0 overflow-hidden rounded-xl border bg-popover p-0 text-popover-foreground shadow-lg ring-0 data-[size=default]:max-w-none">
          <ConfirmBody
            k={k}
            repo={repo}
            cli={cli}
            pending={pending}
            Title={AlertDialogTitle}
            Desc={AlertDialogDescription}
            onCancel={() => setOpen(false)}
            onOk={() => {
              if (!action) {
                onOk?.();
                setOpen(false);
                return;
              }
              start(async () => {
                setResult(await action());
                onOk?.();
                setOpen(false);
              });
            }}
          />
        </AlertDialogContent>
      </AlertDialog>
      {result ? (
        <span role="status" className="sr-only">
          {result.message}
        </span>
      ) : null}
    </>
  );
}
