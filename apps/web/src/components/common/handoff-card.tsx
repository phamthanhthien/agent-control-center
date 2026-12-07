'use client';

import Link from 'next/link';
import { useState, type ComponentProps } from 'react';
import { Button } from '@acc/ui/components/button';
import { Icon, type IconName } from './icon';
import { MorphStateIcon } from './morph-state-icon';
import { R } from './redact';
import { StatusBadge } from './status-badge';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import { useLocale, usePrefs } from '@/lib/prefs';
import type { HandoffCard, HandoffCardData, HandoffStatus } from '@/lib/server/handoff';
import { Ago } from './repo-common';

/* The Handoff card (docs/spec-handoff.md §8): status, who wrote it and when, goal and next step, and the Copy resume prompt button. */

type Pair = { en: string; vi: string };

export const H = {
  title: { en: 'Handoff', vi: 'Bàn giao' },
  hint: {
    en: 'What a new session needs to pick this work up, on any account or tool. Stored on this machine only.',
    vi: 'Những gì phiên mới cần để làm tiếp việc này, trên tài khoản hay tool nào cũng được. Chỉ lưu trên máy này.',
  },
  'st.running': { en: 'Running', vi: 'Đang chạy' },
  'st.turn_done': { en: 'Turn done', vi: 'Xong lượt' },
  'st.interrupted': { en: 'Cut off mid-turn', vi: 'Bị ngắt giữa lượt' },
  'st.ended': { en: 'Ended', vi: 'Đã kết thúc' },
  goal: { en: 'Goal', vi: 'Mục tiêu' },
  next: { en: 'Next step', vi: 'Việc tiếp theo' },
  files: { en: 'Changed files', vi: 'File đã đổi' },
  clean: { en: 'No uncommitted changes', vi: 'Không có thay đổi chưa commit' },
  lastCommit: { en: 'last commit', vi: 'commit cuối' },
  failed: { en: 'Failed commands', vi: 'Lệnh lỗi' },
  updated: { en: 'Updated', vi: 'Cập nhật' },
  by: { en: 'by', vi: 'bởi' },
  branch: { en: 'Branch', vi: 'Nhánh' },
  unset: { en: 'Not written yet', vi: 'Chưa ghi' },
  stale: { en: 'The agent wrote this before the latest events.', vi: 'Agent ghi phần này trước các sự kiện mới nhất.' },
  copy: { en: 'Copy resume prompt', vi: 'Copy prompt làm tiếp' },
  copied: { en: 'Copied', vi: 'Đã copy' },
  threads: { en: 'All threads', vi: 'Tất cả mạch việc' },
  off: {
    en: 'Handoff is off for this repo. Nothing is recorded or printed into new sessions.',
    vi: 'Bàn giao đang tắt cho repo này. Không ghi gì và không đưa vào phiên mới.',
  },
  offLink: { en: 'Change in Settings > Privacy', vi: 'Đổi trong Cài đặt > Riêng tư' },
  none: {
    en: 'No handoff yet. It appears after the first turn in this repo and branch.',
    vi: 'Chưa có bản bàn giao. Nó xuất hiện sau lượt đầu tiên trong repo và nhánh này.',
  },
  hidden: { en: 'Hidden while Redact names is on', vi: 'Đã ẩn khi bật Che tên' },
  sessions: { en: 'sessions', vi: 'phiên' },
  turns: { en: 'turns', vi: 'lượt' },
} satisfies Record<string, Pair>;

export type HKey = keyof typeof H;

export function useH() {
  const lang = useLocale();
  return (k: HKey) => H[k][lang] ?? H[k].en;
}

const ST: Record<HandoffStatus, [kind: 'running' | 'synced' | 'error' | 'disabled', icon: IconName]> = {
  running: ['running', 'loader'],
  turn_done: ['synced', 'check'],
  interrupted: ['error', 'alert'],
  ended: ['disabled', 'minus'],
};

/** Icon plus label, never color alone. */
export function HandoffChip({ status }: { status: HandoffStatus }) {
  const h = useH();
  const [kind, icon] = ST[status];
  return (
    <StatusBadge kind={kind}>
      <Icon n={icon} className={status === 'running' ? 'pulse' : ''} />
      {h(`st.${status}` as HKey)}
    </StatusBadge>
  );
}

const TOOLS: Record<string, string> = { kiro: 'Kiro', cursor: 'Cursor', 'claude-code': 'Claude Code', codex: 'Codex', hermes: 'Hermes Agent' };

export function toolName(tool: string | null, surface: string | null): string {
  const name = tool ? (TOOLS[tool] ?? tool) : '—';
  return surface === 'cli' ? `${name} CLI` : surface === 'ide' ? `${name} IDE` : name;
}

/** Text that the Redact names switch hides: prompts, goals and file names. */
export function Hidden({ children }: { children: React.ReactNode }) {
  const [{ redact }] = usePrefs();
  const h = useH();
  if (!redact) return <>{children}</>;
  return (
    <span className="text-muted-foreground" title={h('hidden')}>
      •••
    </span>
  );
}

export function ResumeButton({
  data,
  variant = 'default',
  size = 'default',
  className,
}: {
  data: HandoffCardData;
  variant?: ComponentProps<typeof Button>['variant'];
  size?: ComponentProps<typeof Button>['size'];
  className?: string;
}) {
  const h = useH();
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      onClick={() => {
        // Redact names only hides what is on screen. The copy is for pasting into a tool, so it carries the real brief.
        void navigator.clipboard?.writeText(data.resumePrompt).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      <MorphStateIcon off="copy" on="tick" state={done} />
      {done ? h('copied') : h('copy')}
    </Button>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="lbl">{label}</dt>
      <dd className="mt-1 text-[13px] break-words">{children}</dd>
    </div>
  );
}

export function HandoffCardView({ card, showThreads = true }: { card: HandoffCard; showThreads?: boolean }) {
  const h = useH();
  return (
    <Card size="flat" render={<section />} aria-labelledby="h-handoff" data-handoff>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div>
          <h2 id="h-handoff" className="flex items-center gap-2 text-[15px] font-semibold">
            {h('title')}
            {card.state === 'ok' ? <HandoffChip status={card.data.status} /> : null}
          </h2>
          <p className="text-xs text-muted-foreground">{h('hint')}</p>
        </div>
        {card.state === 'ok' ? (
          <div className="flex flex-wrap items-center gap-2">
            {showThreads ? (
              <Button variant="secondary" render={<Link href="/threads" />} nativeButton={false}>
                <Icon n="gitbranch" />
                {h('threads')}
              </Button>
            ) : null}
            <ResumeButton data={card.data} />
          </div>
        ) : null}
      </div>
      {card.state === 'off' ? (
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-[13px] text-muted-foreground">
          <Icon n="lock" />
          <span>{h('off')}</span>
          <Link className="ml-auto text-primary hover:underline" href="/settings/privacy">
            {h('offLink')}
          </Link>
        </div>
      ) : null}
      {card.state === 'none' ? <p className="px-4 py-3 text-[13px] text-muted-foreground">{h('none')}</p> : null}
      {card.state === 'ok' ? <HandoffBody data={card.data} nowMs={card.nowMs} /> : null}
    </Card>
  );
}

function HandoffBody({ data, nowMs }: { data: HandoffCardData; nowMs: number }) {
  const h = useH();
  const unset = <span className="text-muted-foreground">{h('unset')}</span>;
  return (
    <div className="space-y-3 p-4">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <Row label={h('goal')}>{data.goal ? <Hidden>{data.goal}</Hidden> : unset}</Row>
        <Row label={h('next')}>{data.next ? <Hidden>{data.next}</Hidden> : unset}</Row>
        <Row label={h('updated')}>
          <Ago iso={data.updatedAt} nowMs={nowMs} /> · {h('by')}{' '}
          <span className="mono">{data.tools.length > 1 ? data.tools.join(' + ') : toolName(data.tool, data.surface)}</span>
        </Row>
        <Row label={h('branch')}>
          <span className="mono inline-flex items-center gap-1.5">
            <Icon n="gitbranch" className="text-muted-foreground" />
            {data.branch}
            {data.spec ? <span className="text-muted-foreground"> · {data.spec}</span> : null}
          </span>
          <span className="ml-2 text-xs text-muted-foreground">
            <R kind="repo">{data.workspace}</R> · {data.sessions} {h('sessions')} · {data.turns} {h('turns')}
          </span>
        </Row>
        {data.files.length > 0 ? (
          <Row label={h('files')}>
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
          <Row label={h('files')}>
            <span className="text-muted-foreground">
              {h('clean')}
              {data.cleanSince ? ` · ${h('lastCommit')}: ${data.cleanSince}` : ''}
            </span>
          </Row>
        ) : null}
        {data.failed.length > 0 ? (
          <Row label={h('failed')}>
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
      {data.stale ? <p className="text-xs text-muted-foreground">{h('stale')}</p> : null}
    </div>
  );
}
