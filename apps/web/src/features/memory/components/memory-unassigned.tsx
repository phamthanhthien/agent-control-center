'use client';

import { Button } from '@acc/ui/components/button';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/data-table';
import type { UnassignedFolder } from '@acc/db';
import { Icon } from '@/components/common/icon';
import { Ago } from '@/components/common/repo-common';
import { useRedact } from '@/components/common/redact';
import { registerUnassignedAction } from '@/features/memory/server/actions';
import { useLocale } from '@/lib/prefs';
import { RunnerMessage, useRunner } from './memory-parts';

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

function useT() {
  const lang = useLocale();
  return (key: TKey) => T[key][lang] ?? T[key].en;
}

export function UnassignedPanel({ folders, nowMs }: { folders: UnassignedFolder[]; nowMs: number }) {
  const t = useT();
  const mask = useRedact();
  const runner = useRunner();
  const total = folders.reduce((sum, item) => sum + item.sessions, 0);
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
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('folder')}</TableHead>
                <TableHead className="text-right">{t('sessions')}</TableHead>
                <TableHead className="text-right">{t('readable')}</TableHead>
                <TableHead>{t('last')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {folders.map((item) => (
                <TableRow key={item.folder ?? '(none)'}>
                  <TableCell className="h-auto py-2">
                    {item.folder ? (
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
                    )}
                  </TableCell>
                  <TableCell className="mono text-right text-xs">{item.sessions}</TableCell>
                  <TableCell className="mono text-right text-xs">{item.extractable}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    <Ago iso={item.lastAt} nowMs={nowMs} />
                  </TableCell>
                  <TableCell className="text-right">
                    {item.folder && item.exists ? (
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
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
