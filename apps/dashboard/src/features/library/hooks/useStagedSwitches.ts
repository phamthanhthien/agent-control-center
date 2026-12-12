import { useCallback, useMemo, useState } from 'react';
import type { SwitchChangeInput, SwitchChoice } from '@acc/server-client/browser';
import { useApplySwitchesMutation } from '@/services/mutations/library/useApplySwitchesMutation';
import { stageChange, type StagedSwitches, type SwitchRow } from '../lib/switch-state';

/** Staged switch changes of one page, and the call that applies them as one batch. */
export function useStagedSwitches() {
  const [staged, setStaged] = useState<StagedSwitches>(new Map());
  const mutation = useApplySwitchesMutation();
  const stage = useCallback(
    (row: SwitchRow, workspaceId: string | null, state: SwitchChoice) => setStaged((current) => stageChange(current, row, workspaceId, state)),
    []
  );
  const discard = useCallback(() => {
    setStaged(new Map());
    mutation.reset();
  }, [mutation]);
  const changes = useMemo<SwitchChangeInput[]>(() => [...staged.values()], [staged]);
  const apply = useCallback(() => {
    if (changes.length === 0) return;
    mutation.mutate(changes, { onSuccess: () => setStaged(new Map()) });
  }, [changes, mutation]);
  return { staged, changes, stage, discard, apply, mutation };
}
