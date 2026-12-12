import { Button } from '@/components/ui/button';
import { Tag } from '@/components/ui/tag';
import { Card } from '@/components/ui/card';
import { useCallback, useMemo } from 'react';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import type { UnassignedFolder } from '@/services/api/types';
import { Icon } from '@/components/common/Icon';
import { Ago } from '@/components/common/RepoCommon';
import { useRedact } from '@/components/common/Redact';
import { registerUnassignedAction } from '@/features/memory/lib/actions';
import { useLocale } from '@/hooks/usePrefs';
import { RunnerMessage, useRunner } from './MemoryParts';

/* Settings > Memory: imported sessions that ran in a folder ACC does not know. Registering the folder gives them to a repo, and the
 * memories in them start to count. Nothing is written inside the folder. */

type Pair = { en: string; vi: string };

const T = {
  title: { en: 'Imported sessions in unknown folders', vi: 'Phiên đã nhập ở thư mục chưa biết' },
  hint: {
    en: 'These chats ran in folders that are not registered repos, so they hold no memory yet. Register a folder to give its sessions to a repo: the rules read them at once and the LLM pass is queued under the daily limits. Nothing is written inside the folder.',
    vi: 'Các phiên này chạy trong thư mục chưa đăng ký thành repo nên chưa tạo trí nhớ. Đăng ký thư mục để giao phiên cho một repo: tầng luật đọc ngay, tầng LLM xếp hàng theo hạn mức hằng ngày. Không ghi gì vào thư mục.',
  },
  none: { en: 'Every imported session belongs to a repo.', vi: 'Mọi phiên đã nhập đều thuộc một repo.' },
  folder: { en: 'Folder', vi: 'Thư mục' },
  sessions: { en: 'Sessions', vi: 'Phiên' },
  readable: { en: 'With 3+ turns', vi: 'Từ 3 lượt' },
  last: { en: 'Last', vi: 'Gần nhất' },
  register: { en: 'Register workspace', vi: 'Đăng ký workspace' },
  root: { en: 'repo root', vi: 'gốc repo' },
  gone: { en: 'not on this machine', vi: 'không có trên máy này' },
  noFolder: { en: 'No folder (the chat’s files could not be placed)', vi: 'Không có thư mục (không xác định được file của phiên)' },
  confirm: { en: 'Register {folder} as a workspace and give it {n} sessions?', vi: 'Đăng ký {folder} thành workspace và giao cho nó {n} phiên?' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

/** Panel copy in the current language. Stable per language, so table columns can memoize on it. */
function useT() {
  const lang = useLocale();
  return useCallback((key: TKey) => T[key][lang] ?? T[key].en, [lang]);
}

export function UnassignedPanel({ folders, nowMs }: { folders: UnassignedFolder[]; nowMs: number }) {
  const t = useT();
  const mask = useRedact();
  const runner = useRunner();
  const total = folders.reduce((sum, item) => sum + item.sessions, 0);
  const columns = useMemo<DataTableColumnDef<UnassignedFolder>[]>(
    () => [
      {
        id: 'folder',
        accessorFn: (item) => item.folder ?? undefined,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('folder')}</DataTableColumnHeader>,
        cell: ({ row }) => {
          const item = row.original;
          return item.folder ? (
            <>
              <span className="mono text-xs break-all">{mask(item.folder)}</span>
              {item.exists && item.root && item.root !== item.folder ? (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t('root')}: <span className="mono">{mask(item.root)}</span>
                </span>
              ) : null}
              {!item.exists ? <span className="mt-0.5 block text-xs text-muted-foreground">{t('gone')}</span> : null}
            </>
          ) : (
            <span className="text-xs text-muted-foreground">{t('noFolder')}</span>
          );
        },
        meta: { label: t('folder'), cellClassName: 'h-auto py-2' },
      },
      {
        id: 'sessions',
        accessorFn: (item) => item.sessions,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('sessions')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.sessions,
        meta: { label: t('sessions'), cellClassName: 'mono text-xs', align: 'right' },
      },
      {
        id: 'readable',
        accessorFn: (item) => item.extractable,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('readable')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.extractable,
        meta: { label: t('readable'), cellClassName: 'mono text-xs', align: 'right' },
      },
      {
        id: 'last',
        accessorFn: (item) => item.lastAt ?? undefined,
        sortDescFirst: true,
        sortUndefined: 'last',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('last')}</DataTableColumnHeader>,
        cell: ({ row }) => <Ago iso={row.original.lastAt} nowMs={nowMs} />,
        meta: { label: t('last'), cellClassName: 'whitespace-nowrap text-muted-foreground' },
      },
      {
        id: 'register',
        enableSorting: false,
        enableHiding: false,
        header: '',
        cell: ({ row }) => {
          const item = row.original;
          return item.folder && item.exists ? (
            <Button
              type="button"
              variant="secondary"
              size="compact"
              disabled={runner.pending}
              onClick={() => {
                const target = item.root ?? item.folder!;
                if (window.confirm(t('confirm').replace('{folder}', mask(target)).replace('{n}', String(item.sessions))))
                  runner.run(() => registerUnassignedAction(target));
              }}
            >
              <Icon n="plus" />
              {t('register')}
            </Button>
          ) : null;
        },
        meta: { align: 'right' },
      },
    ],
    [t, mask, runner, nowMs]
  );
  return (
    <Card size="flat" render={<section />} aria-labelledby="h-mem-unassigned">
      <div className="border-b px-4 py-3">
        <h2 id="h-mem-unassigned" className="text-[15px] font-semibold">
          {t('title')} <Tag>{total}</Tag>
        </h2>
        <p className="max-w-3xl text-xs text-muted-foreground">{t('hint')}</p>
      </div>
      {folders.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('none')}</p>
      ) : (
        <div className="overflow-x-auto">
          <DataTable columns={columns} data={folders} getRowId={(item) => item.folder ?? '(none)'} layout="auto" density="compact" />
        </div>
      )}
      {runner.message ? (
        <div className="border-t px-4 py-2">
          <RunnerMessage runner={runner} />
        </div>
      ) : null}
    </Card>
  );
}
