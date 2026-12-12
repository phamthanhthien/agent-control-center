import type { UseMutationResult } from '@tanstack/react-query';
import type { AppliedSwitches } from '@/services/api/library';
import type { SwitchChangeInput } from '@acc/server-client/browser';
import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';

/** Sticky bar of staged changes: how many, Apply and Discard, and what the server answered. */
export function ApplyBar({
  changes,
  mutation,
  onApply,
  onDiscard,
}: {
  changes: SwitchChangeInput[];
  mutation: UseMutationResult<AppliedSwitches, Error, SwitchChangeInput[]>;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const { t } = useI18n();
  const failed = mutation.data?.syncs.filter((item) => !item.ok) ?? [];
  const showResult = changes.length === 0 && (mutation.isSuccess || mutation.isError);
  if (changes.length === 0 && !showResult) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky bottom-4 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-lg border bg-popover px-4 py-3 text-[13px] shadow-md"
    >
      {changes.length > 0 ? (
        <>
          <span className="font-medium">{t('d.lib.staged', { n: changes.length })}</span>
          {mutation.isError ? <span className="min-w-0 flex-1 text-error">{mutation.error.message}</span> : <span className="flex-1" />}
          <Button type="button" variant="secondary" disabled={mutation.isPending} onClick={onDiscard}>
            {t('d.lib.discard')}
          </Button>
          <Button type="button" disabled={mutation.isPending} onClick={onApply}>
            <Icon n={mutation.isPending ? 'loader' : 'check'} className={mutation.isPending ? 'animate-spin' : ''} />
            {t('d.lib.apply')}
          </Button>
        </>
      ) : mutation.isSuccess ? (
        <span className={failed.length > 0 ? 'text-error' : 'text-synced'}>
          {mutation.data.applied === 0
            ? t('d.lib.saved_none')
            : failed.length > 0
              ? t('d.lib.saved_failed', { n: mutation.data.applied, failed: failed.length })
              : t('d.lib.saved', { n: mutation.data.applied, repos: mutation.data.syncs.length })}
        </span>
      ) : null}
    </div>
  );
}
