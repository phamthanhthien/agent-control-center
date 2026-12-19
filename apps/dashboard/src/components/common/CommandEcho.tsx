import { CopyButton } from '@/components/common/CopyButton';
import { useI18n } from '@/hooks/useI18n';
import { failureMessage } from '@/services/api/writes';

/** The `acc` command that does what a dialog is about to do, with a copy button (the "same as" line of a confirm dialog). */
export function CommandEcho({ command }: { command: string }) {
  const { t } = useI18n();
  return (
    <div>
      <p className="lbl mb-1">{t('v.hm_same_as')}</p>
      <div className="flex items-center gap-2 rounded-md border bg-muted px-3 py-2">
        <code className="mono flex-1 truncate text-xs">{command}</code>
        <CopyButton text={command} />
      </div>
    </div>
  );
}

/** Why a write did not happen: the server's reason, or a plain fallback. Shown next to the button that started it. */
export function WriteFailure({ error }: { error: unknown }) {
  const { t } = useI18n();
  return (
    <p role="alert" className="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-[13px] text-error">
      {failureMessage(error, t('v.hm_err_generic'))}
    </p>
  );
}
