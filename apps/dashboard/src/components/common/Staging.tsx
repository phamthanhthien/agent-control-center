import { createContext, useCallback, useContext, useEffect, useMemo, useState, useTransition } from 'react';
import { useAppRouter as useRouter } from '@/hooks/useAppRouter';
import { Button } from '@/components/ui/button';
import { Confirm } from './Confirm';
import { CopyButton } from './CopyButton';
import { Icon } from './Icon';
import { MorphStateIcon } from './MorphStateIcon';
import { useV } from '@/hooks/useT';
import { useApplySwitchesMutation } from '@/services/mutations/library/useApplySwitchesMutation';
import type { ActionResult } from '@/services/api/types';

export type Choice = 'on' | 'off' | 'inherit';

export interface ApplySwitchResult extends ActionResult {
  syncs: { workspaceId: string; ok: boolean; message: string }[];
}
export type SwitchKind = 'rule' | 'skill';

export interface StagedChange {
  kind: SwitchKind;
  id: string;
  /** null is the global switch. */
  workspaceId: string | null;
  state: Choice;
}

interface StagingValue {
  staged: StagedChange[];
  /** The staged choice for one switch, or undefined when nothing is staged for it. */
  choice(kind: SwitchKind, id: string, workspaceId: string | null): Choice | undefined;
  /** Stage a choice. Staging the stored value again removes the pending change. */
  stage(change: StagedChange, stored: Choice): void;
  discard(): void;
}

const Staging = createContext<StagingValue | null>(null);

const keyOf = (kind: SwitchKind, id: string, workspaceId: string | null) => `${kind}\u0000${id}\u0000${workspaceId ?? ''}`;

export function useStaging(): StagingValue {
  const value = useContext(Staging);
  if (!value) throw new Error('useStaging needs StagingProvider');
  return value;
}

/** `acc rule off docs-english --workspace admin-portal` */
export function cliFor(change: StagedChange): string {
  return `acc ${change.kind} ${change.state} ${change.id}${change.workspaceId ? ` --workspace ${change.workspaceId}` : ''}`;
}

export function StagingProvider({ children }: { children: React.ReactNode }) {
  const [map, setMap] = useState<Map<string, StagedChange>>(new Map());
  const [result, setResult] = useState<ApplySwitchResult | null>(null);
  const router = useRouter();
  const [, start] = useTransition();
  const applySwitches = useApplySwitchesMutation();

  const stage = useCallback((change: StagedChange, stored: Choice) => {
    setResult(null);
    setMap((current) => {
      const next = new Map(current);
      const key = keyOf(change.kind, change.id, change.workspaceId);
      if (change.state === stored) next.delete(key);
      else next.set(key, change);
      return next;
    });
  }, []);
  const discard = useCallback(() => setMap(new Map()), []);
  useEffect(() => {
    if (!result?.ok) return;
    const timer = setTimeout(() => setResult(null), 5000);
    return () => clearTimeout(timer);
  }, [result]);
  const staged = useMemo(() => [...map.values()], [map]);
  const value = useMemo<StagingValue>(
    () => ({ staged, stage, discard, choice: (kind, id, workspaceId) => map.get(keyOf(kind, id, workspaceId))?.state }),
    [staged, stage, discard, map]
  );

  /** POST /api/v1/library/switches, with the result text apps/web's applySwitchChanges action writes. */
  async function applySwitchChanges(changes: StagedChange[]): Promise<ApplySwitchResult> {
    try {
      const result = await applySwitches.mutateAsync(changes);
      const failed = result.syncs.filter((item) => !item.ok);
      const message =
        result.applied === 0
          ? 'Nothing changed.'
          : `Saved ${result.applied} change${result.applied === 1 ? '' : 's'} and synced ${result.syncs.length - failed.length} workspace${result.syncs.length - failed.length === 1 ? '' : 's'}${failed.length ? `, ${failed.length} failed` : ''}.`;
      return { ok: failed.length === 0, message, syncs: result.syncs };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Could not apply the changes', syncs: [] };
    }
  }

  async function apply(): Promise<ApplySwitchResult> {
    const res = await applySwitchChanges(staged);
    setResult(res);
    if (res.ok) {
      setMap(new Map());
      start(() => router.refresh());
    }
    return res;
  }

  return (
    <Staging.Provider value={value}>
      {children}
      <PendingBar staged={staged} result={result} onDiscard={discard} onApply={apply} onDismiss={() => setResult(null)} />
    </Staging.Provider>
  );
}

function PendingBar({
  staged,
  result,
  onDiscard,
  onApply,
  onDismiss,
}: {
  staged: StagedChange[];
  result: ApplySwitchResult | null;
  onDiscard: () => void;
  onApply: () => Promise<ApplySwitchResult>;
  onDismiss: () => void;
}) {
  const v = useV();
  const cli = staged.map(cliFor).join(' && ');
  if (staged.length === 0 && !result) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4" id="acc-pending">
      {staged.length > 0 ? (
        <div className="pointer-events-auto flex max-w-3xl items-center gap-4 rounded-xl border bg-popover px-4 py-3 text-popover-foreground shadow-lg">
          <div className="min-w-0">
            <p className="text-[13px] font-medium">{staged.length === 1 ? v('pb_changes_one') : v('pb_changes_n', { n: staged.length })}</p>
            <div className="flex items-center gap-1">
              <p className="mono max-w-[34rem] truncate text-xs text-muted-foreground" title={cli} aria-label={v('pb_cli')}>
                {cli}
              </p>
              <CopyButton text={cli} />
            </div>
            {result && !result.ok ? (
              <p role="alert" className="mt-1 text-xs text-error">
                {v('pb_failed')}: {result.message}
              </p>
            ) : null}
          </div>
          <Button type="button" variant="ghost" onClick={onDiscard}>
            {v('pb_discard')}
          </Button>
          <Confirm
            k={staged.length === 1 ? 'applySwitch' : 'applySwitches'}
            cli={cli}
            vars={{ count: staged.length }}
            action={onApply}
            trigger={
              <Button type="button" variant="default">
                <Icon n="check" />
                {v('pb_apply')}
              </Button>
            }
          />
        </div>
      ) : result ? (
        <div
          role="status"
          className="pointer-events-auto flex max-w-xl items-start gap-2 rounded-xl border bg-popover px-4 py-3 text-[13px] text-popover-foreground shadow-lg"
        >
          <MorphStateIcon off="alert" on="check" state={result.ok} className={result.ok ? 'mt-0.5 text-synced' : 'mt-0.5 text-error'} />
          <div className="min-w-0">
            <p>{result.ok ? `${v('pb_saved')}. ${result.message}` : `${v('pb_failed')}: ${result.message}`}</p>
            {result.syncs
              .filter((item) => !item.ok)
              .map((item) => (
                <p key={item.workspaceId} className="text-xs text-error">
                  {item.workspaceId}: {item.message}
                </p>
              ))}
          </div>
          <Button type="button" variant="ghost" size="xs" className="-my-1" aria-label={v('pb_dismiss')} onClick={onDismiss}>
            <Icon n="x" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
