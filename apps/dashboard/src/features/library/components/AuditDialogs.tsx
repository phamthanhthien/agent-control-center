import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { AuditRow, AuditView, Suggestion } from '@acc/server-client/browser';
import { CopyButton } from '@/components/common/CopyButton';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDismissFindingMutation, useOnDemandMutation, useShortenMutation } from '@/services/mutations/library/useAuditMutations';
import { useStartSessionMutation } from '@/services/mutations/acp/useStartSessionMutation';
import { useAcpPageQuery } from '@/services/queries/acp/useAcpPageQuery';
import { useAuditText } from '../hooks/useAuditText';
import { dismissCommand, handoffBranch, handoffPrompt, onDemandCommand, removedDiff } from '../lib/audit';

/** What the person chose to do with a finding. Each one opens a dialog that shows what will happen first. */
export type AuditAction =
  | { kind: 'dismiss'; row: AuditRow }
  | { kind: 'agent'; row: AuditRow; suggestion: Suggestion }
  | { kind: 'demand'; row: AuditRow }
  | { kind: 'shorten'; row: AuditRow };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

interface DialogProps {
  view: AuditView | null;
  workspace: string | null;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** The dialog of the chosen action, or nothing. */
export function AuditDialogs({ action, ...props }: DialogProps & { action: AuditAction | null }) {
  if (!action) return null;
  switch (action.kind) {
    case 'dismiss':
      return <DismissDialog row={action.row} {...props} />;
    case 'demand':
      return <DemandDialog row={action.row} {...props} />;
    case 'shorten':
      return <ShortenDialog row={action.row} {...props} />;
    case 'agent':
      return <AgentDialog row={action.row} suggestion={action.suggestion} {...props} />;
  }
}

/** The terminal twin of an action, with a copy button (as the confirm dialogs of the other pages show it). */
function Command({ text }: { text: string }) {
  const t = useAuditText();
  return (
    <div>
      <p className="lbl mb-1">{t('au.dlg.cli')}</p>
      <div className="flex items-center gap-2 rounded-md border bg-muted px-3 py-2">
        <code className="mono flex-1 truncate text-xs" title={text}>
          {text}
        </code>
        <CopyButton text={text} />
      </div>
    </div>
  );
}

function Failure({ error }: { error: unknown }) {
  const t = useAuditText();
  return error ? (
    <p role="alert" className="text-xs text-error" data-testid="audit-dialog-error">
      {t('au.fail', { message: messageOf(error) })}
    </p>
  ) : null;
}

function DismissDialog({ row, workspace, onClose, onDone }: DialogProps & { row: AuditRow }) {
  const t = useAuditText();
  const dismiss = useDismissFindingMutation();
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent data-testid="audit-dismiss-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('au.dismiss.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('au.dismiss.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <p className="text-[13px]">{row.text}</p>
        <Command text={dismissCommand(row.statementId, workspace)} />
        <Failure error={dismiss.error} />
        <AlertDialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('au.act.cancel')}
          </Button>
          <Button
            type="button"
            disabled={dismiss.isPending}
            data-testid="audit-dismiss-ok"
            onClick={() => dismiss.mutate({ statementId: row.statementId, workspace }, { onSuccess: () => onDone(t('au.dismissed', { id: row.statementId })) })}
          >
            {t('au.dismiss.ok')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DemandDialog({ row, workspace, onClose, onDone }: DialogProps & { row: AuditRow }) {
  const t = useAuditText();
  const demand = useOnDemandMutation();
  if (!workspace) return null;
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent data-testid="audit-demand-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('au.demand.title', { rule: row.ruleId })}</AlertDialogTitle>
          <AlertDialogDescription>{t('au.demand.body', { workspace })}</AlertDialogDescription>
        </AlertDialogHeader>
        <Command text={onDemandCommand(row.ruleId, workspace)} />
        <Failure error={demand.error} />
        <AlertDialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('au.act.cancel')}
          </Button>
          <Button
            type="button"
            disabled={demand.isPending}
            data-testid="audit-demand-ok"
            onClick={() => demand.mutate({ rule: row.ruleId, workspace }, { onSuccess: onDone })}
          >
            {demand.isPending ? <Icon n="loader" className="animate-spin" /> : null}
            {t('au.demand.ok')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const DIFF_LINE = 'block bg-red-500/20';

/** Previews the cut as a diff when it opens; the file is written only on the confirm button. */
function ShortenDialog({ row, workspace, onClose, onDone }: DialogProps & { row: AuditRow }) {
  const t = useAuditText();
  const shorten = useShortenMutation();
  const { mutate } = shorten;
  useEffect(() => {
    if (workspace) mutate({ rule: row.ruleId, statementId: row.statementId, workspace, apply: false });
  }, [mutate, row.ruleId, row.statementId, workspace]);
  if (!workspace) return null;
  const preview = shorten.data && !shorten.data.applied ? shorten.data : null;
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent className="sm:max-w-2xl" data-testid="audit-shorten-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('au.shorten.title', { rule: row.ruleId })}</AlertDialogTitle>
          <AlertDialogDescription>{t('au.shorten.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        {preview ? (
          <div className="space-y-1" data-testid="audit-shorten-diff">
            <p className="text-xs text-muted-foreground">{t('au.shorten.file', { path: preview.path, line: preview.startLine })}</p>
            <pre className="mono max-h-60 overflow-auto rounded bg-muted p-2 text-xs leading-snug">
              {preview.added && <span className="block">+ {preview.added}</span>}
              {removedDiff(preview.removed, preview.startLine).map((line) => (
                <span key={line.line} className={DIFF_LINE}>
                  {line.text || ' '}
                </span>
              ))}
            </pre>
          </div>
        ) : shorten.isPending ? (
          <p className="text-xs text-muted-foreground">{t('au.shorten.loading')}</p>
        ) : null}
        {shorten.isError ? (
          <div className="space-y-1">
            <Failure error={shorten.error} />
            <p className="text-xs text-muted-foreground">{t('au.shorten.cli')}</p>
          </div>
        ) : null}
        <AlertDialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('au.act.cancel')}
          </Button>
          <Button
            type="button"
            disabled={!preview || shorten.isPending}
            data-testid="audit-shorten-ok"
            onClick={() =>
              mutate(
                { rule: row.ruleId, statementId: row.statementId, workspace, apply: true },
                { onSuccess: (done) => onDone(t('au.shorten.done', { path: done.path })) }
              )
            }
          >
            {t('au.shorten.ok')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Shows the agent and the exact prompt, then starts a session in a new worktree of the workspace (the normal approval cards apply). */
function AgentDialog({ row, suggestion, workspace, onClose }: DialogProps & { row: AuditRow; suggestion: Suggestion }) {
  const t = useAuditText();
  const navigate = useNavigate();
  const page = useAcpPageQuery();
  const start = useStartSessionMutation();
  const ready = (page.data?.agents ?? []).filter((agent) => !agent.problem);
  const [picked, setPicked] = useState<string | null>(null);
  const agent = picked && ready.some((item) => item.id === picked) ? picked : (ready[0]?.id ?? '');
  const prompt = handoffPrompt(row, suggestion);
  const [error, setError] = useState<string | null>(null);
  if (!workspace) return null;

  const submit = () => {
    setError(null);
    start.mutate(
      { agent, workspaceId: workspace, prompt, workspaceMode: 'worktree', branch: handoffBranch(row) },
      {
        onSuccess: (result) => {
          if (!result.ok || !result.sessionId) return setError(result.message);
          onClose();
          void navigate({ to: '/console', search: { session: result.sessionId } });
        },
        onError: (err) => setError(messageOf(err)),
      }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="audit-agent-dialog">
        <DialogHeader>
          <DialogTitle>{t('au.agent.title')}</DialogTitle>
          <DialogDescription>{t('au.agent.body', { workspace })}</DialogDescription>
        </DialogHeader>
        {ready.length === 0 && !page.isPending ? (
          <p className="text-[13px] text-muted-foreground">{t('au.agent.none')}</p>
        ) : (
          <div className="space-y-1">
            <label htmlFor="audit-agent" className="lbl">
              {t('au.agent.pick')}
            </label>
            <FormSelect
              id="audit-agent"
              value={agent}
              onValueChange={setPicked}
              options={ready.map((item) => ({ value: item.id, label: item.label }))}
              size="sm"
              aria-label={t('au.agent.pick')}
            />
          </div>
        )}
        <div className="space-y-1">
          <p className="lbl">{t('au.agent.prompt')}</p>
          <pre
            className="mono max-h-64 overflow-auto rounded-md border bg-muted p-3 text-xs leading-snug whitespace-pre-wrap"
            tabIndex={0}
            data-testid="audit-agent-prompt"
          >
            {prompt}
          </pre>
        </div>
        <Failure error={error} />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={start.isPending}>
            {t('au.act.cancel')}
          </Button>
          <Button type="button" onClick={submit} disabled={start.isPending || !agent} data-testid="audit-agent-start">
            {start.isPending ? <Icon n="loader" className="animate-spin" /> : null}
            {start.isPending ? t('au.agent.starting') : t('au.agent.start')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
