import { TipButton } from '@/components/common/Tip';
import { useState, useTransition } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { reportError } from '@/configs/query-client';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { CONFIRM as BASE_CONFIRM, type ConfirmKey as BaseConfirmKey } from '@/lib/i18n/shell-dict';
import { V } from '@/lib/i18n/v4';
import type { ActionResult } from '@/services/api/types';
import { useLocale } from '@/hooks/usePrefs';
import { CopyButton } from './CopyButton';
import { useT } from '@/hooks/useT';
import { Icon } from './Icon';

/** Prefer `@/components/common/copy-button`; re-export kept for existing imports. */
export { CopyButton };

export type ConfirmKey = BaseConfirmKey | 'applySwitches' | 'applySwitch' | 'restoreConfig';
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
  restoreConfig: {
    en: [V.cfg_restore_title.en, V.cfg_restore_body.en, V.cfg_restore_ok.en],
    vi: [V.cfg_restore_title.vi, V.cfg_restore_body.vi, V.cfg_restore_ok.vi],
    cli: 'acc config restore <path> --id <id>',
  },
};

/** Real values for the placeholders in the confirm copy (see the comment above CONFIRM in `@/lib/shell-dict`). */
export type ConfirmVars = {
  files?: number;
  workspaces?: number;
  machine?: string;
  rulesVersion?: string;
  adapters?: string[];
  preset?: string;
  /** Target version of a preset update. Unknown or null drops the "to <version>" clause. */
  presetVersion?: string | null;
  /** Replaces `{n}` in the switch confirm copy. */
  count?: number;
};

const PLACEHOLDER = /\{(\w+)(?::([^|}]*))?(?:\|([^}]*))?\}/g;

function filesText(n: number, lang: 'en' | 'vi') {
  return lang === 'vi' ? `${n} file` : `${n} file${n === 1 ? '' : 's'}`;
}

function workspacesText(n: number, lang: 'en' | 'vi') {
  if (lang === 'vi') return n === 1 ? '1 workspace' : `cả ${n} workspace`;
  return n === 1 ? 'the 1 workspace' : `all ${n} workspaces`;
}

/** Values by placeholder name for one language. A name that is missing here is unknown. */
function confirmValues(lang: 'en' | 'vi', repo?: string, vars: ConfirmVars = {}): Record<string, string | undefined> {
  const n = vars.workspaces;
  return {
    repo,
    machine: vars.machine,
    rules: vars.rulesVersion ? `rules@${vars.rulesVersion}` : undefined,
    preset: vars.preset,
    presetVersion: vars.presetVersion ?? undefined,
    files: vars.files === undefined ? undefined : filesText(vars.files, lang),
    workspaces: n === undefined ? undefined : workspacesText(n, lang),
    adapters: vars.adapters ? (vars.adapters.length ? vars.adapters.join(', ') : 'none') : undefined,
    n: vars.count === undefined ? undefined : String(vars.count),
  };
}

/**
 * Fill the placeholders of a confirm template: `{name}`, `{name|fallback}` and `{name: text with % |fallback}`.
 * An unknown value without a fallback leaves nothing behind, so the sentence still reads correctly.
 */
export function fillConfirm(text: string, values: Record<string, string | undefined>): string {
  return text.replace(PLACEHOLDER, (_match, name: string, withValue: string | undefined, fallback: string | undefined) => {
    const value = values[name];
    if (value === undefined || value === '') return fallback ?? '';
    return withValue === undefined ? value : withValue.split('%').join(value);
  });
}

/** Body of the confirm dialog (shell.js `confirmMarkup`). Also rendered statically on the UI states page. */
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
  const values = confirmValues(lang, repo, vars);
  const sub = (text: string | undefined) => fillConfirm(text ?? '', values);
  const command = cli ?? sub(c.cli);
  return (
    <div className="w-[min(30rem,92vw)]">
      <div className="space-y-3 p-5">
        <div className="flex items-start gap-3">
          <span className={`grid size-8 shrink-0 place-items-center rounded-full ${c.danger ? 'bg-error/15 text-error' : 'bg-primary/15 text-primary'}`}>
            <Icon n={c.danger ? 'alert' : 'refresh'} />
          </span>
          <div>
            <Title className="text-[15px] font-semibold">{sub(s[0])}</Title>
            <Desc className="mt-1 text-[13px] text-muted-foreground">{sub(s[1])}</Desc>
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
          {sub(s[2])}
        </Button>
      </div>
    </div>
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
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger render={trigger} nativeButton={trigger.type === TipButton ? true : undefined} />
        <AlertDialogContent className="w-auto max-w-none gap-0 overflow-hidden rounded-xl border bg-popover p-0 text-popover-foreground shadow-lg ring-0 data-[size=default]:max-w-none data-[size=default]:sm:max-w-none">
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
                const done = await action();
                setResult(done);
                // A write changes what the pages read: refetch them, as a server render did in apps/web. A refusal is toasted.
                if (done.ok) await queryClient.invalidateQueries();
                else reportError(new Error(done.message));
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
