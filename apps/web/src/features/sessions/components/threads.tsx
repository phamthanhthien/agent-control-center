'use client';

import Link from 'next/link';
import { Button } from '@acc/ui/components/button';
import { Card } from '@acc/ui/components/card';
import { BackLink } from '@/components/common/back-link';
import { R } from '@/components/common/redact';
import { useLocale } from '@/lib/prefs';
import type { HandoffCardData, ThreadsData } from '@/lib/server/handoff';
import { Ago } from '@/components/common/repo-common';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { HandoffChip, Hidden, ResumeButton, toolName, useH } from '@/components/common/handoff-card';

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

function ThreadsTable({ rows, nowMs }: { rows: HandoffCardData[]; nowMs: number }) {
  const lang = useLocale();
  const t = (k: keyof typeof T) => T[k][lang] ?? T[k].en;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('repo')}</TableHead>
          <TableHead>{t('branch')}</TableHead>
          <TableHead>{t('status')}</TableHead>
          <TableHead>{t('goal')}</TableHead>
          <TableHead>{t('next')}</TableHead>
          <TableHead>{t('updated')}</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={`${row.workspace}/${row.branch}/${row.spec}`}>
            <TableCell className="mono text-xs">
              <Link className="hover:underline" href={`/workspaces/${encodeURIComponent(row.workspace)}`}>
                <R kind="repo">{row.workspace}</R>
              </Link>
            </TableCell>
            <TableCell className="mono text-xs">
              {row.branch}
              {row.spec ? <span className="text-muted-foreground"> · {row.spec}</span> : null}
            </TableCell>
            <TableCell>
              <HandoffChip status={row.status} />
            </TableCell>
            <TableCell className="max-w-[22rem] truncate text-[13px]">
              {row.goal ? <Hidden>{row.goal}</Hidden> : <span className="text-muted-foreground">—</span>}
            </TableCell>
            <TableCell className="max-w-[22rem] truncate text-[13px]">
              {row.next ? <Hidden>{row.next}</Hidden> : <span className="text-muted-foreground">—</span>}
            </TableCell>
            <TableCell className="text-[13px] whitespace-nowrap text-muted-foreground">
              <Ago iso={row.updatedAt} nowMs={nowMs} /> · {toolName(row.tool, row.surface)}
            </TableCell>
            <TableCell>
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
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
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
      {data.threads.length === 0 ? (
        <Card size="flat" render={<p />} className="px-4 py-6 text-center text-[13px] text-muted-foreground">
          {t('empty')}
        </Card>
      ) : null}
      {data.threads.length > 0 ? (
        <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-open">
          <div className="border-b px-4 py-3">
            <h2 id="h-open" className="text-[15px] font-semibold">
              {t('open')} <span className="mono text-xs font-normal text-muted-foreground">{open.length}</span>
            </h2>
            <p className="text-xs text-muted-foreground">{h('hint')}</p>
          </div>
          {open.length > 0 ? <ThreadsTable rows={open} nowMs={data.nowMs} /> : <p className="px-4 py-3 text-[13px] text-muted-foreground">{t('noOpen')}</p>}
        </Card>
      ) : null}
      {ended.length > 0 ? (
        <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-ended">
          <div className="border-b px-4 py-3">
            <h2 id="h-ended" className="text-[15px] font-semibold">
              {t('ended')} <span className="mono text-xs font-normal text-muted-foreground">{ended.length}</span>
            </h2>
          </div>
          <ThreadsTable rows={ended} nowMs={data.nowMs} />
        </Card>
      ) : null}
    </div>
  );
}
