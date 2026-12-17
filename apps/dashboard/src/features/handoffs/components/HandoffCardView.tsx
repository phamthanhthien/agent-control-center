import type { RepoHandoffResponse } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { DOT } from '@/lib/glyphs';
import { toolName } from '../lib/handoff';
import { HandoffChip } from './HandoffChip';
import { Hidden } from './Hidden';
import { ResumeButton } from './ResumeButton';

type CardData = Extract<RepoHandoffResponse, { state: 'ok' }>['data'];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="lbl">{label}</dt>
      <dd className="mt-1 text-[13px] break-words">{children}</dd>
    </div>
  );
}

/** The Handoff card: status, who wrote it and when, goal and next step, and the Copy resume prompt button (apps/web `HandoffCardView`). */
export function HandoffCardView({ card, showThreads = true }: { card: RepoHandoffResponse; showThreads?: boolean }) {
  const { t } = useI18n();
  return (
    <Card size="flat" render={<section aria-labelledby="h-handoff" />} data-handoff>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div>
          <h2 id="h-handoff" className="flex items-center gap-2 text-[15px] font-semibold">
            {t('d.h.title')}
            {card.state === 'ok' ? <HandoffChip status={card.data.status} /> : null}
          </h2>
          <p className="text-xs text-muted-foreground">{t('d.h.hint')}</p>
        </div>
        {card.state === 'ok' ? (
          <div className="flex flex-wrap items-center gap-2">
            {showThreads ? (
              <Button variant="secondary" render={<Link to="/threads" />} nativeButton={false}>
                <Icon n="gitbranch" />
                {t('d.h.threads')}
              </Button>
            ) : null}
            <ResumeButton prompt={card.data.resumePrompt} />
          </div>
        ) : null}
      </div>
      {card.state === 'off' ? (
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-[13px] text-muted-foreground">
          <Icon n="lock" />
          <span>{t('d.h.off')}</span>
          <Link className="ml-auto text-primary hover:underline" to="/settings/handoff">
            {t('d.h.offLink')}
          </Link>
        </div>
      ) : null}
      {card.state === 'none' ? <p className="px-4 py-3 text-[13px] text-muted-foreground">{t('d.h.none')}</p> : null}
      {card.state === 'ok' ? <HandoffBody data={card.data} nowMs={card.nowMs} /> : null}
    </Card>
  );
}

function HandoffBody({ data, nowMs }: { data: CardData; nowMs: number }) {
  const { t } = useI18n();
  const unset = <span className="text-muted-foreground">{t('d.h.unset')}</span>;
  return (
    <div className="space-y-3 p-4">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <Row label={t('d.h.goal')}>{data.goal ? <Hidden>{data.goal}</Hidden> : unset}</Row>
        <Row label={t('d.h.next')}>{data.next ? <Hidden>{data.next}</Hidden> : unset}</Row>
        <Row label={t('d.h.updated')}>
          <Ago iso={data.updatedAt} nowMs={nowMs} /> {DOT} {t('d.h.by')}{' '}
          <span className="mono">{data.tools.length > 1 ? data.tools.join(' + ') : toolName(data.tool, data.surface)}</span>
        </Row>
        <Row label={t('d.h.branch')}>
          <span className="mono inline-flex items-center gap-1.5">
            <Icon n="gitbranch" className="text-muted-foreground" />
            {data.branch}
            {data.spec ? (
              <span className="text-muted-foreground">
                {' '}
                {DOT} {data.spec}
              </span>
            ) : null}
          </span>
          <span className="ml-2 text-xs text-muted-foreground">
            <R kind="repo">{data.workspace}</R> {DOT} {data.sessions} {t('d.h.sessions')} {DOT} {data.turns} {t('d.h.turns')}
          </span>
        </Row>
        {data.files.length > 0 ? (
          <Row label={t('d.h.files')}>
            <Hidden>
              <span className="flex flex-wrap gap-1">
                {data.files.map((file) => (
                  <Tag key={file} className="mono">
                    {file}
                  </Tag>
                ))}
              </span>
            </Hidden>
          </Row>
        ) : data.cleanSince !== null ? (
          <Row label={t('d.h.files')}>
            <span className="text-muted-foreground">
              {t('d.h.clean')}
              {data.cleanSince ? ` ${DOT} ${t('d.h.lastCommit')}: ${data.cleanSince}` : ''}
            </span>
          </Row>
        ) : null}
        {data.failed.length > 0 ? (
          <Row label={t('d.h.failed')}>
            <span className="flex flex-wrap gap-1">
              {data.failed.map((command) => (
                <Tag key={command} className="mono">
                  {command}
                </Tag>
              ))}
            </span>
          </Row>
        ) : null}
      </dl>
      {data.stale ? <p className="text-xs text-muted-foreground">{t('d.h.stale')}</p> : null}
    </div>
  );
}
