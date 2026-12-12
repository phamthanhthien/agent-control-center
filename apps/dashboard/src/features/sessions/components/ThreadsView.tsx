import { useMemo } from 'react';
import { AppLink as Link } from '@/components/common/AppLink';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { BackLink } from '@/components/common/BackLink';
import { R } from '@/components/common/Redact';
import { useLocale } from '@/hooks/usePrefs';
import type { HandoffCardData, ThreadsData } from '@/services/api/types';
import { Ago } from '@/components/common/RepoCommon';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef, type DataTableFeatures } from '@/components/ui/data-table';
import type { Column } from '@tanstack/react-table';
import { HoverText } from '@/components/common/HoverText';
import { SectionMotion } from '@/components/common/SectionMotion';
import { HandoffChip, Hidden, ResumeButton, toolName, useH } from '@/components/common/HandoffCard';

/* Threads: one row per repo and branch, with the open ones (running, cut off, turn done) first. */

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

/** Sortable thread header; `label` is already in the page language. */
function ThreadHead({ column, label }: { column: Column<DataTableFeatures, HandoffCardData, unknown>; label: string }) {
  return (
    <DataTableColumnHeader column={column} sortLabel={label}>
      {label}
    </DataTableColumnHeader>
  );
}

/** Goal and next step: one line, the full text on hover (masked while "Redact names" is on). */
function ThreadText({ text }: { text: string | null }) {
  if (!text) return <span className="text-muted-foreground">—</span>;
  return (
    <HoverText tip={<Hidden>{text}</Hidden>} className="max-w-[22rem]">
      <Hidden>{text}</Hidden>
    </HoverText>
  );
}

const threadRowId = (row: HandoffCardData) => `${row.workspace}/${row.branch}/${row.spec}`;

function ThreadsTable({ rows, nowMs }: { rows: HandoffCardData[]; nowMs: number }) {
  const lang = useLocale();
  const columns = useMemo<DataTableColumnDef<HandoffCardData>[]>(() => {
    const t = (k: keyof typeof T) => T[k][lang] ?? T[k].en;
    return [
      {
        id: 'repo',
        accessorFn: (row) => row.workspace,
        header: ({ column }) => <ThreadHead column={column} label={t('repo')} />,
        cell: ({ row }) => (
          <Link className="hover:underline" href={`/workspaces/${encodeURIComponent(row.original.workspace)}`}>
            <R kind="repo">{row.original.workspace}</R>
          </Link>
        ),
        meta: { cellClassName: 'mono text-xs' },
      },
      {
        id: 'branch',
        accessorFn: (row) => row.branch,
        header: ({ column }) => <ThreadHead column={column} label={t('branch')} />,
        cell: ({ row }) => (
          <>
            {row.original.branch}
            {row.original.spec ? <span className="text-muted-foreground"> · {row.original.spec}</span> : null}
          </>
        ),
        meta: { cellClassName: 'mono text-xs' },
      },
      {
        id: 'status',
        enableSorting: false,
        header: () => t('status'),
        cell: ({ row }) => <HandoffChip status={row.original.status} />,
      },
      {
        id: 'goal',
        enableSorting: false,
        header: () => t('goal'),
        cell: ({ row }) => <ThreadText text={row.original.goal} />,
        meta: { cellClassName: 'max-w-[22rem] text-[13px]' },
      },
      {
        id: 'next',
        enableSorting: false,
        header: () => t('next'),
        cell: ({ row }) => <ThreadText text={row.original.next} />,
        meta: { cellClassName: 'max-w-[22rem] text-[13px]' },
      },
      {
        id: 'updated',
        accessorFn: (row) => row.updatedAt,
        sortDescFirst: true,
        header: ({ column }) => <ThreadHead column={column} label={t('updated')} />,
        cell: ({ row }) => (
          <>
            <Ago iso={row.original.updatedAt} nowMs={nowMs} /> · {toolName(row.original.tool, row.original.surface)}
          </>
        ),
        meta: { cellClassName: 'text-[13px] whitespace-nowrap text-muted-foreground' },
      },
      {
        id: 'actions',
        enableSorting: false,
        enableHiding: false,
        header: () => null,
        cell: ({ row }) => (
          <span className="flex items-center justify-end gap-1.5 whitespace-nowrap">
            {row.original.lastSessionId ? (
              <Button
                variant="ghost"
                size="compact"
                className="whitespace-nowrap"
                render={<Link href={`/sessions/${encodeURIComponent(row.original.lastSessionId)}`} />}
                nativeButton={false}
              >
                {t('session')}
              </Button>
            ) : null}
            <ResumeButton data={row.original} variant="secondary" size="compact" className="whitespace-nowrap" />
          </span>
        ),
      },
    ];
  }, [lang, nowMs]);
  return <DataTable columns={columns} data={rows} getRowId={threadRowId} layout="auto" density="compact" />;
}

export function ThreadsView({ data }: { data: ThreadsData }) {
  const lang = useLocale();
  const h = useH();
  const t = (k: keyof typeof T) => T[k][lang] ?? T[k].en;
  const open = data.threads.filter((row) => row.status !== 'ended');
  const ended = data.threads.filter((row) => row.status === 'ended');
  return (
    <div data-page="threads" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0}>
        <BackLink />
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="text-[13px] text-muted-foreground">{t('hint')}</p>
      </SectionMotion>
      {data.threads.length === 0 ? (
        <SectionMotion index={1}>
          <Card size="flat" render={<p />} className="px-4 py-6 text-center text-[13px] text-muted-foreground">
            {t('empty')}
          </Card>
        </SectionMotion>
      ) : null}
      {data.threads.length > 0 ? (
        <SectionMotion index={1}>
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-open">
            <div className="border-b px-4 py-3">
              <h2 id="h-open" className="text-[15px] font-semibold">
                {t('open')} <span className="mono text-xs font-normal text-muted-foreground">{open.length}</span>
              </h2>
              <p className="text-xs text-muted-foreground">{h('hint')}</p>
            </div>
            {open.length > 0 ? <ThreadsTable rows={open} nowMs={data.nowMs} /> : <p className="px-4 py-3 text-[13px] text-muted-foreground">{t('noOpen')}</p>}
          </Card>
        </SectionMotion>
      ) : null}
      {ended.length > 0 ? (
        <SectionMotion index={2}>
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-ended">
            <div className="border-b px-4 py-3">
              <h2 id="h-ended" className="text-[15px] font-semibold">
                {t('ended')} <span className="mono text-xs font-normal text-muted-foreground">{ended.length}</span>
              </h2>
            </div>
            <ThreadsTable rows={ended} nowMs={data.nowMs} />
          </Card>
        </SectionMotion>
      ) : null}
    </div>
  );
}
