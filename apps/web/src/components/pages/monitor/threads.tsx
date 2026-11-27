'use client';

import Link from 'next/link';
import { Button } from '@acc/ui/components/button';
import { BackLink } from '@/components/acc/back-link';
import { R } from '@/components/acc/redact';
import { useLocale } from '@/lib/prefs';
import type { HandoffCardData, ThreadsData } from '@/lib/handoff';
import { Ago } from './common';
import { HandoffChip, Hidden, ResumeButton, toolName, useH } from './handoff-card';

/* Threads: one row per repo and branch, with the open ones (running, cut off, turn done) first (docs/spec-handoff.md §8). */

type Pair = { en: string; vi: string };

const T = {
  title: { en: 'Threads', vi: 'Mạch việc' },
  hint: {
    en: 'One thread per repo and branch. Open the unfinished ones from any account or tool with the resume prompt.',
    vi: 'Mỗi repo và nhánh là một mạch việc. Mạch đang dở có thể làm tiếp từ tài khoản hay tool nào bằng prompt làm tiếp.',
  },
  open: { en: 'Open threads', vi: 'Mạch đang dở' },
  ended: { en: 'Ended threads', vi: 'Mạch đã xong' },
  noOpen: { en: 'No open threads.', vi: 'Không có mạch nào đang dở.' },
  empty: {
    en: 'No threads yet. A thread appears after the first agent turn in a registered repo.',
    vi: 'Chưa có mạch việc. Mạch xuất hiện sau lượt đầu của agent trong một repo đã đăng ký.',
  },
  repo: { en: 'Repo', vi: 'Repo' },
  branch: { en: 'Branch', vi: 'Nhánh' },
  status: { en: 'Status', vi: 'Trạng thái' },
  goal: { en: 'Goal', vi: 'Mục tiêu' },
  next: { en: 'Next step', vi: 'Việc tiếp theo' },
  updated: { en: 'Updated', vi: 'Cập nhật' },
  session: { en: 'Last session', vi: 'Phiên cuối' },
} satisfies Record<string, Pair>;

function Table({ rows, nowMs }: { rows: HandoffCardData[]; nowMs: number }) {
  const lang = useLocale();
  const t = (k: keyof typeof T) => T[k][lang] ?? T[k].en;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className="th">{t('repo')}</th>
            <th className="th">{t('branch')}</th>
            <th className="th">{t('status')}</th>
            <th className="th">{t('goal')}</th>
            <th className="th">{t('next')}</th>
            <th className="th">{t('updated')}</th>
            <th className="th" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.workspace}/${row.branch}/${row.spec}`}>
              <td className="td mono text-xs">
                <Link className="hover:underline" href={`/workspaces/${encodeURIComponent(row.workspace)}`}>
                  <R kind="repo">{row.workspace}</R>
                </Link>
              </td>
              <td className="td mono text-xs">
                {row.branch}
                {row.spec ? <span className="text-muted-foreground"> · {row.spec}</span> : null}
              </td>
              <td className="td">
                <HandoffChip status={row.status} />
              </td>
              <td className="td max-w-[22rem] truncate text-[13px]">
                {row.goal ? <Hidden>{row.goal}</Hidden> : <span className="text-muted-foreground">—</span>}
              </td>
              <td className="td max-w-[22rem] truncate text-[13px]">
                {row.next ? <Hidden>{row.next}</Hidden> : <span className="text-muted-foreground">—</span>}
              </td>
              <td className="td text-[13px] whitespace-nowrap text-muted-foreground">
                <Ago iso={row.updatedAt} nowMs={nowMs} /> · {toolName(row.tool, row.surface)}
              </td>
              <td className="td">
                <span className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                  {row.lastSessionId ? (
                    <Button
                      variant="ghost"
                      size="compact"
                      className="whitespace-nowrap"
                      render={<Link href={`/sessions/${encodeURIComponent(row.lastSessionId)}`} />}
                      nativeButton={false}
                    >
                      {t('session')}
                    </Button>
                  ) : null}
                  <ResumeButton data={row} variant="secondary" size="compact" className="whitespace-nowrap" />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ThreadsView({ data }: { data: ThreadsData }) {
  const lang = useLocale();
  const h = useH();
  const t = (k: keyof typeof T) => T[k][lang] ?? T[k].en;
  const open = data.threads.filter((row) => row.status !== 'ended');
  const ended = data.threads.filter((row) => row.status === 'ended');
  return (
    <div data-page="threads" className="mx-auto max-w-[1440px] space-y-4">
      <div>
        <BackLink />
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="text-[13px] text-muted-foreground">{t('hint')}</p>
      </div>
      {data.threads.length === 0 ? <p className="card px-4 py-6 text-center text-[13px] text-muted-foreground">{t('empty')}</p> : null}
      {data.threads.length > 0 ? (
        <section className="card overflow-hidden" aria-labelledby="h-open">
          <div className="border-b px-4 py-3">
            <h2 id="h-open" className="text-[15px] font-semibold">
              {t('open')} <span className="mono text-xs font-normal text-muted-foreground">{open.length}</span>
            </h2>
            <p className="text-xs text-muted-foreground">{h('hint')}</p>
          </div>
          {open.length > 0 ? <Table rows={open} nowMs={data.nowMs} /> : <p className="px-4 py-3 text-[13px] text-muted-foreground">{t('noOpen')}</p>}
        </section>
      ) : null}
      {ended.length > 0 ? (
        <section className="card overflow-hidden" aria-labelledby="h-ended">
          <div className="border-b px-4 py-3">
            <h2 id="h-ended" className="text-[15px] font-semibold">
              {t('ended')} <span className="mono text-xs font-normal text-muted-foreground">{ended.length}</span>
            </h2>
          </div>
          <Table rows={ended} nowMs={data.nowMs} />
        </section>
      ) : null}
    </div>
  );
}
