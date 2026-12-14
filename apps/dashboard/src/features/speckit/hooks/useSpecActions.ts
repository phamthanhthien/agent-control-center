import { useState } from 'react';
import type { FlowActionResult } from '@acc/server-client/browser';
import { useI18n } from '@/hooks/useI18n';
import { useSpecAgentMutation, useSpecResetMutation, useSpecSwitchMutation } from '@/services/mutations/speckit/useSpecFlowMutations';

/** What the rows of the spec screen can do. Every write refetches the spec; a refused one leaves its reason in `note`. */
export interface SpecActions {
  busy: boolean;
  /** The reason of the last refused write, or ''. */
  note: string;
  setSwitch(nodeKey: string, enabled: boolean): void;
  reset(nodeKey: string): void;
  /** `nodeKey` empty is the whole flow; `agent: null` removes the assignment. */
  assign(nodeKey: string, agent: string | null): void;
}

export function useSpecActions(workspace: string, feature: string): SpecActions {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  const toggle = useSpecSwitchMutation(workspace, feature);
  const clear = useSpecResetMutation(workspace, feature);
  const agent = useSpecAgentMutation(workspace, feature);
  const handlers = {
    onSuccess: (result: FlowActionResult) => setNote(result.ok ? '' : result.message),
    onError: (error: unknown) => setNote(error instanceof Error ? error.message : t('d.err.title')),
  };
  return {
    busy: toggle.isPending || clear.isPending || agent.isPending,
    note,
    setSwitch: (nodeKey, enabled) => {
      setNote('');
      toggle.mutate({ nodeKey, enabled }, handlers);
    },
    reset: (nodeKey) => {
      setNote('');
      clear.mutate({ nodeKey }, handlers);
    },
    assign: (nodeKey, next) => {
      setNote('');
      agent.mutate({ nodeKey, agent: next }, handlers);
    },
  };
}
