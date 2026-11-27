'use client';

import { useState, useTransition } from 'react';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from '@acc/ui/components/alert-dialog';
import { Button } from '@acc/ui/components/button';
import { CONFIRM as BASE_CONFIRM, type ConfirmKey as BaseConfirmKey } from '@/lib/shell-dict';
import { V } from '@/lib/dict/v4';
import type { ActionResult } from '@/lib/actions';
import { useLocale } from '@/lib/prefs';
import { useT } from './i18n';
import { Icon } from './icon';

export type ConfirmKey = BaseConfirmKey | 'applySwitches' | 'applySwitch';
type ConfirmEntry = { en: readonly string[]; vi: readonly string[]; cli: string; danger?: boolean };

const switchConfirm = (title: 'cf_title' | 'cf_title_one'): ConfirmEntry => ({
  en: [V[title].en, V.cf_body.en, V.cf_ok.en],
  vi: [V[title].vi, V.cf_body.vi, V.cf_ok.vi],
  cli: '',
});

const CONFIRM: Record<ConfirmKey, ConfirmEntry> = {
  ...(BASE_CONFIRM as Record<BaseConfirmKey, ConfirmEntry>),
  applySwitches: switchConfirm('cf_title'),
  applySwitch: switchConfirm('cf_title_one'),
};

/** Real values for the sample numbers and names in the shell.js CONFIRM copy. */
export type ConfirmVars = {
  files?: number;
  workspaces?: number;
  machine?: string;
  rulesVersion?: string;
  adapters?: string[];
  preset?: string;
  /** null removes the sample version ("to 1.3.0") when the target version is unknown. */
  presetVersion?: string | null;
  /** Replaces `{n}` in the switch confirm copy. */
  count?: number;
};

/**
 * Replace the mockup sample values in confirm copy (shell.js `confirmMarkup` only swaps the repo name) with real ones.
 * Values that are not passed keep the mockup text, which only happens on the /states reference page.
 */
function sub(text: string, repo?: string, vars: ConfirmVars = {}) {
  let out = repo ? text.split('example-repo').join(repo) : text;
  if (vars.count !== undefined) out = out.split('{n}').join(String(vars.count));
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (vars.files !== undefined) out = out.replace(/\b3 files\b/g, plural(vars.files, 'file')).replace(/\b3 file\b/g, `${vars.files} file`);
  if (vars.workspaces !== undefined) {
    const n = vars.workspaces;
    out = out
      .replace(/\ball 5 workspaces\b/g, n === 1 ? 'the 1 workspace' : `all ${n} workspaces`)
      .replace(/\b[45] workspaces\b/g, plural(n, 'workspace'))
      .replace(/\b[45] workspace\b/g, `${n} workspace`);
  }
  if (vars.machine) out = out.split('my-machine-01').join(vars.machine);
  if (vars.rulesVersion) out = out.split('rules@1.3.0').join(`rules@${vars.rulesVersion}`);
  if (vars.adapters) out = out.split('Cursor, Kiro, AGENTS.md').join(vars.adapters.length ? vars.adapters.join(', ') : 'none');
  if (vars.preset) out = out.split('example-repo').join(vars.preset);
  if (vars.presetVersion) out = out.split(' 1.3.0?').join(` ${vars.presetVersion}?`);
  if (vars.presetVersion === null) out = out.replace(/ (to|lên) 1\.3\.0\?/, '?');
  return out;
}

/** Body of the confirm dialog (shell.js `confirmMarkup`). Also used statically on states.html. */
export function ConfirmBody({
  k,
  repo,
  vars,
  cli,
  onCancel,
  onOk,
  pending,
  Title = 'h2',
  Desc = 'p',
}: {
  k: ConfirmKey;
  repo?: string;
  vars?: ConfirmVars;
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
  const command = cli ?? sub(c.cli, repo, vars);
  return (
    <div className="w-[min(30rem,92vw)]">
      <div className="space-y-3 p-5">
        <div className="flex items-start gap-3">
          <span className={`grid size-8 shrink-0 place-items-center rounded-full ${c.danger ? 'bg-error/15 text-error' : 'bg-primary/15 text-primary'}`}>
            <Icon n={c.danger ? 'alert' : 'refresh'} />
          </span>
          <div>
            <Title className="text-[15px] font-semibold">{sub(s[0], repo, vars)}</Title>
            <Desc className="mt-1 text-[13px] text-muted-foreground">{sub(s[1], repo, vars)}</Desc>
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
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="button" variant={c.danger ? 'destructive' : 'default'} onClick={onOk} disabled={pending}>
          {sub(s[2], repo, vars)}
        </Button>
      </div>
    </div>
  );
}

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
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
    </Button>
  );
}

/**
 * Write action with confirmation (`data-confirm`). `trigger` is the button element; `action` is an optional server action
 * run on OK. Without `action` the dialog only shows the CLI equivalent (Phase 1 read-only copy).
 */
export function Confirm({
  k,
  repo,
  vars,
  cli,
  action,
  onOk,
  trigger,
}: {
  k: ConfirmKey;
  repo?: string;
  vars?: ConfirmVars;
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
            vars={vars}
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
