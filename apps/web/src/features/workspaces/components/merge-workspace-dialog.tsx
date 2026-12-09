'use client';

import { useEffect, useReducer } from 'react';
import { useRouter } from 'next/navigation';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@acc/ui/components/dialog';
import { fillConfirm } from '@/components/common/confirm';
import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { MERGE_DICT, type MergeKey } from '@/features/workspaces/dict';
import { loadMergeTargetsAction, mergeWorkspaceAction, planMergeAction } from '@/features/workspaces/server/merge-actions';
import { initialMerge, mergeReducer, toInput } from './merge-flow';
import { MergeView, type MergeT } from './merge-view';

/** Merge copy with `{x}` placeholders filled. A missing key is a type error. */
export function useMerge(): MergeT {
  const lang = useLocale();
  return (key: MergeKey, vars: Record<string, string | number | null | undefined> = {}) =>
    fillConfirm(
      pick(MERGE_DICT[key], lang),
      Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, value === null || value === undefined ? undefined : String(value)]))
    );
}

/** "Merge into…" for one workspace row. Everything goes through server actions; the dialog content resets on every opening. */
export function MergeWorkspaceDialog({ repo, open, onOpenChange }: { repo: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-3 overflow-y-auto sm:max-w-xl">
        <MergeBody repo={repo} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function MergeBody({ repo, onClose }: { repo: string; onClose: () => void }) {
  const t = useMerge();
  const router = useRouter();
  const [state, dispatch] = useReducer(mergeReducer, repo, initialMerge);

  useEffect(() => {
    let live = true;
    void loadMergeTargetsAction(repo).then((res) => {
      if (!live) return;
      if (res.ok) dispatch({ type: 'targets', targets: res.targets });
      else dispatch({ type: 'fail', message: res.message });
    });
    return () => {
      live = false;
    };
  }, [repo]);

  const onPlan = () => {
    if (!state.target) return;
    dispatch({ type: 'plan-start' });
    void planMergeAction(repo, state.target).then((res) =>
      dispatch(res.ok ? { type: 'plan', plan: res.plan, backupFolder: res.backupFolder } : { type: 'fail', message: res.message })
    );
  };
  const onGo = () => {
    dispatch({ type: 'start' });
    void mergeWorkspaceAction(toInput(state)).then((res) => {
      if (res.ok) {
        dispatch({ type: 'done', summary: res.summary });
        router.refresh();
      } else dispatch({ type: 'fail', message: res.message });
    });
  };
  const heading = (
    <>
      <DialogTitle>{t('merge.title', { r: repo })}</DialogTitle>
      <DialogDescription>{t('merge.sub')}</DialogDescription>
    </>
  );
  return <MergeView heading={heading} state={state} dispatch={dispatch} t={t} onPlan={onPlan} onGo={onGo} onClose={onClose} />;
}
