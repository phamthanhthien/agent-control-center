'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { BudgetChange, BudgetPreview } from '@acc/cli';
import { Button } from '@acc/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@acc/ui/components/dialog';
import { CopyButton } from '@/components/common/copy-button';
import { Icon } from '@/components/common/icon';
import { agentLabel } from '@/lib/agents';
import { applyBudgetChangeAction, previewBudgetChangeAction } from '@/features/budget/server/actions';
import { nf, useBt } from './budget-parts';

const TITLE = { 'on-demand': 'b.dlg.ondemand', disable: 'b.dlg.disable', restore: 'b.dlg.restore' } as const;

/** The `acc budget` command that does the same, shown in the dialog so the UI never hides what runs. */
function cliOf(workspaceId: string, change: BudgetChange): string {
  return `acc budget ${change.action} ${change.kind} ${change.id} --workspace ${workspaceId} --yes`;
}

/**
 * Preview first, change after confirm: opening the dialog asks for the plan (tokens per agent, files the sync removes),
 * and only the confirm button stores the change and syncs the workspace.
 */
export function ChangeDialog({ workspaceId, change, onClose }: { workspaceId: string; change: BudgetChange | null; onClose: () => void }) {
  return (
    <Dialog open={change !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-xl" data-testid="budget-dialog">
        {/* Keyed by the change, so each opening starts with no preview and no error. */}
        {change ? <ChangeBody key={`${change.action}:${change.kind}:${change.id}`} workspaceId={workspaceId} change={change} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ChangeBody({ workspaceId, change, onClose }: { workspaceId: string; change: BudgetChange; onClose: () => void }) {
  const t = useBt();
  const router = useRouter();
  const [preview, setPreview] = useState<BudgetPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    let live = true;
    void previewBudgetChangeAction(workspaceId, change).then((res) => {
      if (!live) return;
      if (res.ok) setPreview(res.preview);
      else setError(res.message);
    });
    return () => {
      live = false;
    };
  }, [workspaceId, change]);

  const apply = async () => {
    setApplying(true);
    const res = await applyBudgetChangeAction(workspaceId, change);
    setApplying(false);
    if (res.ok) {
      onClose();
      router.refresh();
    } else setError(res.message);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(TITLE[change.action], { kind: change.kind, id: change.id })}</DialogTitle>
        <DialogDescription>{t('b.dlg.sub')}</DialogDescription>
      </DialogHeader>
      {error ? (
        <p role="alert" className="text-xs text-error">
          {t('b.dlg.error', { message: error })}
        </p>
      ) : null}
      {!preview && !error ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <Icon n="loader" className="animate-spin" />
          {t('b.dlg.loading')}
        </p>
      ) : null}
      {preview ? (
        <div className="space-y-3 text-[13px]">
          <div>
            <p className="lbl">{t('b.dlg.tokens')}</p>
            <ul className="mt-1 space-y-0.5">
              {preview.agents.map((agent) => (
                <li key={agent.agentId} className="flex items-baseline justify-between gap-3">
                  <span>{agentLabel(agent.agentId)}</span>
                  <span className="mono tabular-nums">
                    {nf(agent.before)} → {nf(agent.after)}
                    <span className="text-muted-foreground">
                      {' '}
                      ({agent.after - agent.before >= 0 ? '+' : '−'}
                      {nf(Math.abs(agent.after - agent.before))})
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="lbl">{t('b.dlg.files')}</p>
            {preview.files.length === 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">{change.action === 'restore' ? t('b.dlg.files.restore') : t('b.dlg.nofiles')}</p>
            ) : (
              <ul className="mono mt-1 max-h-40 space-y-0.5 overflow-auto text-xs">
                {preview.files.map((file) => (
                  <li key={`${file.targetId}:${file.path}`}>
                    <span className="text-muted-foreground">{file.status}</span> {file.path}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t('b.dlg.cli')}</span>
            <code className="mono truncate rounded bg-muted px-1.5 py-0.5">{cliOf(workspaceId, change)}</code>
            <CopyButton text={cliOf(workspaceId, change)} />
          </div>
        </div>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose} disabled={applying}>
          {t('b.dlg.cancel')}
        </Button>
        <Button type="button" variant="default" disabled={!preview || applying} onClick={() => void apply()}>
          {applying ? <Icon n="loader" className="animate-spin" /> : null}
          {applying ? t('b.dlg.applying') : t('b.dlg.confirm')}
        </Button>
      </DialogFooter>
    </>
  );
}
