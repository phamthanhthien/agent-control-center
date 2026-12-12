import type { ReactNode } from 'react';
import { Link, getRouteApi } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useRuleQuery } from '@/services/queries/library/useRuleQuery';
import { useSwitchesQuery } from '@/services/queries/library/useSwitchesQuery';
import { ApplyBar } from '../components/ApplyBar';
import { NotFoundCard } from '../components/NotFoundCard';
import { SwitchControl } from '../components/SwitchControl';
import { SwitchState } from '../components/SwitchState';
import { WorkspaceSwitches } from '../components/WorkspaceSwitches';
import { useStagedSwitches } from '../hooks/useStagedSwitches';
import { choiceOf, resultOf, storedChoice } from '../lib/switch-state';

const route = getRouteApi('/library/rules/$id');

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="lbl">{label}</p>
      <p className="mt-0.5 break-words">{children}</p>
    </div>
  );
}

/** One rule: its settings, the text agents read, where it is delivered, and its switches. */
export function RulePage() {
  const { t } = useI18n();
  const { id } = route.useParams();
  const rule = useRuleQuery(id);
  const switches = useSwitchesQuery(0, 0);
  const staged = useStagedSwitches();
  if (rule.isPending) return <PageSkeleton cards={0} rows={6} />;
  if (rule.isError) {
    if (rule.error instanceof ApiError && rule.error.status === 404) return <NotFoundCard what={t('d.lib.rule.notfound')} id={id} back="/library/rules" />;
    return <ErrorState error={rule.error} onRetry={() => void rule.refetch()} />;
  }
  const detail = rule.data;
  const row = switches.data?.rules.find((item) => item.id === id);
  return (
    <div data-page="library-rule" className="space-y-4">
      <PageHeader
        size="md"
        title={detail.title}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <span className="mono text-xs">{detail.id}</span>
            <Badge variant="tag">{detail.activation}</Badge>
            {detail.locked ? <Badge variant="primary">{t('d.lib.locked')}</Badge> : null}
            {detail.critical ? <Badge variant="error">{t('d.lib.rule.critical')}</Badge> : null}
          </span>
        }
        actions={
          <>
            <Button variant="secondary" render={<a href={detail.editorUrl} />} nativeButton={false}>
              <Icon n="pencil" />
              {t('d.lib.rule.edit')}
            </Button>
            <Button variant="secondary" render={<Link to="/library/rules" />} nativeButton={false}>
              <Icon n="arrow" className="rotate-180" />
              {t('d.lib.back_rules')}
            </Button>
          </>
        }
      />
      {detail.description ? <p className="text-[13px] text-muted-foreground">{detail.description}</p> : null}

      <Card
        size="flat"
        render={<section aria-label={t('d.lib.rule.settings')} />}
        className="grid gap-x-6 gap-y-3 px-4 py-4 text-[13px] sm:grid-cols-2 lg:grid-cols-4"
      >
        <Fact label={t('d.lib.rule.path')}>
          <span className="mono text-xs">{detail.path}</span>
        </Fact>
        <Fact label={t('d.lib.rule.scope')}>{detail.scope}</Fact>
        <Fact label={t('d.lib.rule.priority')}>
          <span className="mono">{detail.priority}</span>
        </Fact>
        <Fact label={t('d.lib.rule.delivered')}>{detail.applied.length > 0 ? detail.applied.join(', ') : t('d.lib.rule.delivered_none')}</Fact>
        {detail.globs.length > 0 ? (
          <Fact label={t('d.lib.rule.globs')}>
            <span className="mono text-xs">{detail.globs.join(', ')}</span>
          </Fact>
        ) : null}
        {detail.tags.length > 0 ? <Fact label={t('d.lib.rule.tags')}>{detail.tags.join(', ')}</Fact> : null}
        {detail.owner ? <Fact label={t('d.lib.rule.owner')}>{detail.owner}</Fact> : null}
        {detail.since ? <Fact label={t('d.lib.rule.since')}>{detail.since}</Fact> : null}
      </Card>

      <Card size="flat" render={<section aria-labelledby="lib-rule-switch" />} className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
          <h2 id="lib-rule-switch" className="mr-auto text-[15px] font-semibold">
            {t('d.lib.switches')}
          </h2>
          {row ? (
            <>
              <SwitchState result={resultOf(switches.data!, row, null, staged.staged)} />
              <SwitchControl
                label={t('d.lib.global_for', { name: row.title })}
                value={choiceOf(row, null, staged.staged)}
                stored={storedChoice(row, null)}
                disabled={row.locked}
                onChange={(state) => staged.stage(row, null, state)}
              />
            </>
          ) : null}
        </div>
        {switches.isPending ? <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">…</p> : null}
        {switches.isError ? <p className="px-4 py-6 text-center text-[13px] text-error">{switches.error.message}</p> : null}
        {row && switches.data ? <WorkspaceSwitches data={switches.data} row={row} staged={staged.staged} onStage={staged.stage} /> : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card size="flat" render={<section aria-labelledby="lib-rule-body" />} className="overflow-hidden">
          <h2 id="lib-rule-body" className="border-b px-4 py-3 text-[15px] font-semibold">
            {t('d.lib.rule.body')}
          </h2>
          <pre className="mono max-h-[28rem] overflow-auto px-4 py-3 text-xs whitespace-pre-wrap">{detail.body}</pre>
        </Card>
        <Card size="flat" render={<section aria-labelledby="lib-rule-fm" />} className="overflow-hidden">
          <h2 id="lib-rule-fm" className="border-b px-4 py-3 text-[15px] font-semibold">
            {t('d.lib.rule.frontmatter')}
          </h2>
          <pre className="mono max-h-[28rem] overflow-auto px-4 py-3 text-xs whitespace-pre-wrap">{detail.frontmatter}</pre>
        </Card>
      </div>
      <ApplyBar changes={staged.changes} mutation={staged.mutation} onApply={staged.apply} onDiscard={staged.discard} />
    </div>
  );
}
