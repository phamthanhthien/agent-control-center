import { useMemo, useState } from 'react';
import type { AuditRow, AuditView, CorrectionRow, CorrectionsView, Verdict } from '@acc/server-client/browser';
import { AppLink as Link } from '@/components/common/AppLink';
import { CopyButton } from '@/components/common/CopyButton';
import { ErrorState } from '@/components/common/ErrorState';
import { EmptyState } from '@/components/common/EmptyState';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useAgoText } from '@/components/common/Ago';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import { cn } from '@/lib/utils';
import { useRunAuditMutation } from '@/services/mutations/library/useAuditMutations';
import { useAuditQuery, useCorrectionsQuery } from '@/services/queries/library/useAuditQuery';
import { useAuditText } from '../hooks/useAuditText';
import { VERDICTS, VERDICT_CHIP, byVerdict, canLoadOnDemand, canShorten, handoffSuggestion, sessionHref, splitDismissed } from '../lib/audit';
import { AuditDialogs, type AuditAction } from './AuditDialogs';

type Text = ReturnType<typeof useAuditText>;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A verdict as a status chip: the color of design-system.md A2.4, an icon and the word. */
export function VerdictChip({ verdict }: { verdict: Verdict }) {
  const t = useAuditText();
  const chip = VERDICT_CHIP[verdict];
  return (
    <StatusBadge kind={chip.kind} title={t(`au.verdict.${verdict}.h` as const)}>
      <Icon n={chip.icon} />
      {t(`au.verdict.${verdict}` as const)}
    </StatusBadge>
  );
}

/**
 * The rules audit of one workspace (or the global audit), for every rule or for one: a summary, one row per statement,
 * its actions and the corrections behind it. Reading shows what the last audit stored; "Run audit" runs it again.
 * `rule` narrows the panel to one rule (the Audit section of a rule page).
 */
export function AuditPanel({ workspaces, rule, initialWorkspace }: { workspaces: string[]; rule?: string; initialWorkspace?: string | null }) {
  const t = useAuditText();
  const [workspace, setWorkspace] = useState<string | null>(initialWorkspace === undefined ? (workspaces[0] ?? null) : initialWorkspace);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [resolve, setResolve] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [action, setAction] = useState<AuditAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const query = useAuditQuery(workspace, rule);
  const corrections = useCorrectionsQuery(workspace, rule);
  const run = useRunAuditMutation();
  const ago = useAgoText();

  const picker = useMemo(() => workspaces.map((id) => ({ value: id, label: id })), [workspaces]);
  const view = query.data;
  const command = `acc rules audit${workspace ? ` ${workspace}` : ''}${rule ? ` --rule ${rule}` : ''}${resolve ? ' --resolve' : ''}`;

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="space-y-4" data-testid="audit-panel">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] space-y-1">
          <label htmlFor={`audit-ws-${rule ?? 'all'}`} className="lbl">
            {t('au.workspace')}
          </label>
          <FormSelect
            id={`audit-ws-${rule ?? 'all'}`}
            value={workspace ?? ''}
            onValueChange={(next) => {
              setResolve(false);
              setWorkspace(next || null);
              setVerdict(null);
              setNotice(null);
            }}
            options={picker}
            allowEmpty
            emptyLabel={t('au.global')}
            size="sm"
            aria-label={t('au.workspace')}
          />
        </div>
        {workspace && (
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={resolve} onChange={(event) => setResolve(event.target.checked)} />
            {t('au.resolve')}
          </label>
        )}
        <Button
          type="button"
          size="sm"
          disabled={run.isPending}
          onClick={() => {
            setNotice(null);
            setResolve(false);
            run.mutate({ workspace, resolve, ...(rule ? { rule } : {}) });
          }}
          data-testid="audit-run"
        >
          <Icon n={run.isPending ? 'loader' : 'refresh'} className={run.isPending ? 'animate-spin' : undefined} />
          {run.isPending ? t('au.running') : view?.checkedAt ? t('au.rerun') : t('au.run')}
        </Button>
        <div className="flex min-w-0 items-center gap-1.5 pb-1 text-xs text-muted-foreground">
          <span>{t('au.cli')}</span>
          <code className="mono truncate">{command}</code>
          <CopyButton text={command} />
        </div>
        {view?.checkedAt ? (
          <p className="pb-1 text-xs text-muted-foreground" data-testid="audit-checked">
            {t('au.checked', { when: ago(view.checkedAt, Date.now()) })}
          </p>
        ) : null}
      </div>

      {run.isError ? (
        <p role="alert" className="text-xs text-error" data-testid="audit-run-error">
          {t('au.fail', { message: messageOf(run.error) })}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-xs text-muted-foreground" data-testid="audit-notice">
          {notice}
        </p>
      ) : null}

      {query.isPending ? (
        <p className="text-[13px] text-muted-foreground">{t('au.running')}</p>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : view ? (
        <FindingList
          view={view}
          rule={rule}
          verdict={verdict}
          setVerdict={setVerdict}
          showDismissed={showDismissed}
          setShowDismissed={setShowDismissed}
          open={open}
          toggle={toggle}
          onAction={setAction}
          t={t}
        />
      ) : null}

      <CorrectionsList rule={rule} data={corrections.data} t={t} />

      <AuditDialogs
        action={action}
        view={view ?? null}
        workspace={workspace}
        onClose={() => setAction(null)}
        onDone={(message) => {
          setNotice(message);
          setAction(null);
        }}
      />
    </div>
  );
}

function FindingList({
  view,
  rule,
  verdict,
  setVerdict,
  showDismissed,
  setShowDismissed,
  open,
  toggle,
  onAction,
  t,
}: {
  view: AuditView;
  rule: string | undefined;
  verdict: Verdict | null;
  setVerdict: (next: Verdict | null) => void;
  showDismissed: boolean;
  setShowDismissed: (next: boolean) => void;
  open: ReadonlySet<string>;
  toggle: (id: string) => void;
  onAction: (action: AuditAction) => void;
  t: Text;
}) {
  const { shown, dismissed } = splitDismissed(byVerdict(view.findings, verdict));
  const rows = showDismissed ? [...shown, ...dismissed] : shown;
  if (view.findings.length === 0) {
    return (
      <div className="space-y-2">
        {!view.stored ? <p className="text-xs text-muted-foreground">{t('au.nodb')}</p> : null}
        <EmptyState icon="search" tone="bg-primary/10 text-primary" title={t('au.empty.title')} text={rule ? t('au.never') : t('au.empty.text')} />
      </div>
    );
  }
  const { byVerdict: counts } = view.summary;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('au.filter.label')} data-testid="audit-summary">
        <Button type="button" size="xs" variant={verdict === null ? 'default' : 'secondary'} aria-pressed={verdict === null} onClick={() => setVerdict(null)}>
          {t('au.filter.all')} {view.summary.total}
        </Button>
        {VERDICTS.map((item) => (
          <Button
            key={item}
            type="button"
            size="xs"
            variant={verdict === item ? 'default' : 'secondary'}
            aria-pressed={verdict === item}
            disabled={counts[item] === 0}
            onClick={() => setVerdict(verdict === item ? null : item)}
            data-testid={`audit-filter-${item}`}
          >
            {t(`au.verdict.${item}` as const)} {counts[item]}
          </Button>
        ))}
        {counts.enforced > 0 ? (
          <span className="text-xs text-muted-foreground" data-testid="audit-tokens">
            {t('au.sum.tokens', { n: view.summary.enforcedTokens })}
          </span>
        ) : null}
      </div>
      {!view.stored ? <p className="text-xs text-muted-foreground">{t('au.nodb')}</p> : null}
      <Card size="flat" className="overflow-hidden">
        <ul className="divide-y" data-testid="audit-rows">
          {rows.map((row) => (
            <FindingRow
              key={row.statementId}
              row={row}
              view={view}
              showRule={!rule}
              open={open.has(row.statementId)}
              onToggle={() => toggle(row.statementId)}
              onAction={onAction}
              t={t}
            />
          ))}
        </ul>
      </Card>
      {dismissed.length > 0 ? (
        <Button type="button" variant="ghost" size="xs" onClick={() => setShowDismissed(!showDismissed)} data-testid="audit-dismissed-toggle">
          {showDismissed ? t('au.dismissed.hide') : t('au.dismissed.show', { n: dismissed.length })}
        </Button>
      ) : null}
    </div>
  );
}

function FindingRow({
  row,
  view,
  showRule,
  open,
  onToggle,
  onAction,
  t,
}: {
  row: AuditRow;
  view: AuditView;
  showRule: boolean;
  open: boolean;
  onToggle: () => void;
  onAction: (action: AuditAction) => void;
  t: Text;
}) {
  const first = row.suggestions[0];
  const detailId = `audit-detail-${row.statementId}`;
  const handoff = view.workspace !== null && row.status !== 'dismissed' ? handoffSuggestion(row) : null;
  return (
    <li data-testid={`audit-row-${row.statementId}`} data-verdict={row.verdict} className={cn(row.status === 'dismissed' && 'opacity-60')}>
      <div className="flex items-start gap-3 px-4 py-3">
        <div className="w-32 shrink-0">
          <VerdictChip verdict={row.verdict} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-5">{row.text}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {showRule ? (
              <Link href={`/library/rules/${encodeURIComponent(row.ruleId)}`} className="mono hover:underline">
                {row.ruleId}
              </Link>
            ) : null}
            {first ? <span className="mono">{first.title}</span> : <span>{t('au.none')}</span>}
            {row.corrections > 0 ? <Tag data-testid={`audit-corrections-${row.statementId}`}>{t('au.corrected', { n: row.corrections })}</Tag> : null}
            {row.status !== 'open' ? <Tag>{t(`au.status.${row.status}` as const)}</Tag> : null}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={onToggle}
          data-testid={`audit-toggle-${row.statementId}`}
        >
          <Icon n="chevd" className={cn('transition-transform', open && 'rotate-180')} />
          {open ? t('au.close') : t('au.open')}
        </Button>
      </div>
      {open ? (
        <div id={detailId} className="space-y-3 border-t bg-muted/30 px-4 py-3" data-testid={`audit-detail-${row.statementId}`}>
          {row.suggestions.map((item, index) => (
            <div key={`${item.kind}-${item.file}-${index}`} className="space-y-1.5">
              <p className="text-xs font-medium">{t('au.suggest.kind', { kind: item.kind })}</p>
              <p className="text-xs">
                <span className="text-muted-foreground">{t('au.file')}: </span>
                <span className="mono">{item.file}</span>
              </p>
              <div className="relative">
                <pre
                  className="mono overflow-x-auto rounded-md border bg-background p-3 pr-10 text-[12.5px] leading-5"
                  tabIndex={0}
                  aria-label={t('au.snippet')}
                >
                  {item.snippet}
                </pre>
                <CopyButton text={item.snippet} className="absolute top-1.5 right-1.5" />
              </div>
              {item.needs?.length ? (
                <p className="text-xs">
                  <span className="text-muted-foreground">{t('au.needs')}: </span>
                  <span className="mono">{item.needs.join(', ')}</span>
                </p>
              ) : null}
              {item.verify ? (
                <p className="flex items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">{t('au.verify')}:</span>
                  <code className="mono">{item.verify}</code>
                  <CopyButton text={item.verify} />
                </p>
              ) : null}
            </div>
          ))}
          {row.basis.length > 0 ? (
            <p className="text-xs">
              <span className="text-muted-foreground">{t('au.basis')}: </span>
              {row.basis.join('; ')}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{t('au.confidence', { n: Math.round(row.confidence * 100) })}</p>
          {row.status !== 'dismissed' ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {handoff ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onAction({ kind: 'agent', row, suggestion: handoff })}
                  data-testid={`audit-agent-${row.statementId}`}
                >
                  <Icon n="bot" />
                  {t('au.act.agent')}
                </Button>
              ) : null}
              {canLoadOnDemand(view, row.ruleId) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => onAction({ kind: 'demand', row })}
                  data-testid={`audit-demand-${row.statementId}`}
                >
                  {t('au.act.demand')}
                </Button>
              ) : null}
              {canShorten(view, row) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => onAction({ kind: 'shorten', row })}
                  data-testid={`audit-shorten-${row.statementId}`}
                >
                  {t('au.act.shorten')}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => onAction({ kind: 'dismiss', row })}
                data-testid={`audit-dismiss-${row.statementId}`}
              >
                {t('au.act.dismiss')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** What people corrected agents on: the count per rule, then the corrections, each with a link to its session. */
function CorrectionsList({ rule, data, t }: { rule: string | undefined; data: CorrectionsView | undefined; t: Text }) {
  if (!data) return null;
  return (
    <section className="space-y-2" aria-labelledby={`audit-corr-${rule ?? 'all'}`} data-testid="audit-corrections">
      <div>
        <h3 id={`audit-corr-${rule ?? 'all'}`} className="text-[15px] font-semibold">
          {t('au.corr.title')}
        </h3>
        <p className="text-xs text-muted-foreground">{t('au.corr.sub')}</p>
      </div>
      {data.corrections.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t('au.corr.empty')}</p>
      ) : (
        <>
          {!rule && data.byRule.length > 0 ? (
            <p className="flex flex-wrap gap-1.5">
              {data.byRule.map((item) => (
                <Tag key={item.ruleId ?? 'none'}>{t('au.corr.count', { rule: item.ruleId ?? t('au.corr.norule'), n: item.count })}</Tag>
              ))}
            </p>
          ) : null}
          <Card size="flat" className="overflow-hidden">
            <ul className="divide-y text-[13px]">
              {data.corrections.slice(0, 20).map((item) => (
                <CorrectionItem key={item.id} item={item} showRule={!rule} t={t} />
              ))}
            </ul>
          </Card>
        </>
      )}
    </section>
  );
}

function CorrectionItem({ item, showRule, t }: { item: CorrectionRow; showRule: boolean; t: Text }) {
  const href = sessionHref(item);
  return (
    <li className="space-y-0.5 px-4 py-2.5" data-testid={`audit-correction-${item.id}`}>
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <time dateTime={item.createdAt}>{item.createdAt.slice(0, 16).replace('T', ' ')}</time>
        <Tag>{t(`au.corr.method.${item.method}` as const)}</Tag>
        {showRule && item.ruleId ? (
          <Link href={`/library/rules/${encodeURIComponent(item.ruleId)}`} className="mono hover:underline">
            {item.ruleId}
          </Link>
        ) : null}
        {href ? (
          <Link href={href} className="text-primary hover:underline" data-testid={`audit-session-${item.id}`}>
            {t('au.corr.session')}
          </Link>
        ) : null}
      </p>
      {item.wrong ? (
        <p>
          <span className="text-muted-foreground">{t('au.corr.wrong')}: </span>
          {item.wrong}
        </p>
      ) : null}
      <p>
        <span className="text-muted-foreground">{t('au.corr.right')}: </span>
        {item.right}
      </p>
    </li>
  );
}
