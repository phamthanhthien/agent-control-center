'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Icon } from '@/components/acc/icon';
import { R } from '@/components/acc/redact';
import type { ActionResult } from '@/lib/actions';
import { memoryBulkAction, type BulkOp } from '@/lib/memory-actions';
import { useLocale, usePrefs } from '@/lib/prefs';
import type { MemoryRow } from '@acc/db';

/* Shared pieces of the Memory pages and the repo Memory tab (docs/spec-memory.md §8). Copy lives here as en/vi pairs. */

type Pair = { en: string; vi: string };

export const MT = {
  title: { en: 'Memory', vi: 'Trí nhớ' },
  hint: {
    en: 'What ACC knows across all repos, tools and accounts: decisions, fixes, conventions, lessons and facts. Stored on this machine only.',
    vi: 'Những gì ACC biết xuyên mọi repo, tool và tài khoản: quyết định, cách sửa lỗi, quy ước, bài học và hiểu biết hệ thống. Chỉ lưu trên máy này.',
  },
  'tab.all': { en: 'All', vi: 'Tất cả' },
  'tab.review': { en: 'To review', vi: 'Chờ duyệt' },
  'tab.archive': { en: 'Archive', vi: 'Lưu trữ' },
  'tab.graph': { en: 'Graph', vi: 'Đồ thị' },
  'tab.recalls': { en: 'Recall log', vi: 'Log nạp' },
  'type.decision': { en: 'Decision', vi: 'Quyết định' },
  'type.fix': { en: 'Fix', vi: 'Sửa lỗi' },
  'type.convention': { en: 'Convention', vi: 'Quy ước' },
  'type.lesson': { en: 'Lesson', vi: 'Bài học' },
  'type.fact': { en: 'Fact', vi: 'Hiểu biết' },
  'scope.global': { en: 'Global', vi: 'Toàn cục' },
  'scope.repo': { en: 'Repo', vi: 'Repo' },
  'st.pending': { en: 'Unconfirmed', vi: 'Chưa xác nhận' },
  'st.archived': { en: 'Archived', vi: 'Đã lưu trữ' },
  'st.superseded': { en: 'Superseded', vi: 'Đã bị thay' },
  'st.forgotten': { en: 'Forgotten', vi: 'Đã quên' },
  'st.conflict': { en: 'Conflict', vi: 'Mâu thuẫn' },
  'st.stale': { en: 'Stale', vi: 'Có thể cũ' },
  'st.proposed': { en: 'Agent asks to delete', vi: 'Agent đề nghị xoá' },
  pinned: { en: 'Pinned', vi: 'Đã ghim' },
  approve: { en: 'Approve', vi: 'Duyệt' },
  reject: { en: 'Reject', vi: 'Bỏ' },
  pin: { en: 'Pin', vi: 'Ghim' },
  unpin: { en: 'Unpin', vi: 'Bỏ ghim' },
  archive: { en: 'Archive', vi: 'Lưu trữ' },
  restore: { en: 'Restore', vi: 'Khôi phục' },
  forget: { en: 'Forget', vi: 'Quên' },
  deleteNow: { en: 'Delete for good', vi: 'Xoá vĩnh viễn' },
  keep: { en: 'Keep it', vi: 'Giữ lại' },
  stillTrue: { en: 'Still true', vi: 'Vẫn đúng' },
  hidden: { en: 'Hidden while Redact names is on', vi: 'Đã ẩn khi bật Che tên' },
  confirmForget: {
    en: 'Forget this memory? It leaves search and inject now and is purged in 30 days. You can restore it until then.',
    vi: 'Quên mục này? Nó rời khỏi tìm kiếm và nạp ngay, và bị xoá sau 30 ngày. Khôi phục được trong thời gian đó.',
  },
  confirmDelete: {
    en: 'Delete this memory for good, with its versions and recall log? This cannot be undone.',
    vi: 'Xoá hẳn mục này cùng phiên bản và log nạp? Không hoàn tác được.',
  },
  confidence: { en: 'Confidence', vi: 'Độ tin' },
  seen: { en: 'Seen', vi: 'Gặp' },
  updated: { en: 'Updated', vi: 'Cập nhật' },
  text: { en: 'Memory', vi: 'Mục' },
  type: { en: 'Type', vi: 'Loại' },
  where: { en: 'Where', vi: 'Phạm vi' },
} satisfies Record<string, Pair>;

export type MKey = keyof typeof MT;

export function useMT() {
  const lang = useLocale();
  return (k: MKey) => MT[k][lang] ?? MT[k].en;
}

/** Memory text. Hidden while Redact names is on, because a memory can quote prompts, paths and names. */
export function MemoryText({ children }: { children: React.ReactNode }) {
  const [{ redact }] = usePrefs();
  const m = useMT();
  if (!redact) return <>{children}</>;
  return (
    <span className="text-muted-foreground" title={m('hidden')}>
      •••
    </span>
  );
}

export function TypeTag({ type }: { type: MemoryRow['type'] }) {
  const m = useMT();
  return <span className="tag">{m(`type.${type}` as MKey)}</span>;
}

export function ScopeCell({ memory }: { memory: MemoryRow }) {
  const m = useMT();
  if (memory.scope === 'global') {
    return (
      <span className="inline-flex items-center gap-1">
        <Icon n="globe" />
        {m('scope.global')}
        {memory.originWorkspace ? (
          <span className="text-muted-foreground">
            {' · '}
            <R kind="repo">{memory.originWorkspace}</R>
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <span className="mono text-xs">
      <R kind="repo">{memory.originWorkspace ?? '—'}</R>
    </span>
  );
}

/** Chips for everything that needs a person to look. Icon plus words, never color alone. */
export function StateChips({ memory }: { memory: MemoryRow }) {
  const m = useMT();
  return (
    <>
      {memory.pinned ? (
        <span className="chip st-primary">
          <Icon n="flag" />
          {m('pinned')}
        </span>
      ) : null}
      {memory.status === 'pending' ? (
        <span className="chip st-drift">
          <Icon n="alert" />
          {m('st.pending')}
        </span>
      ) : null}
      {memory.conflict ? (
        <span className="chip st-error">
          <Icon n="alert" />
          {m('st.conflict')}
        </span>
      ) : null}
      {memory.stale ? (
        <span className="chip st-drift">
          <Icon n="clock" />
          {m('st.stale')}
        </span>
      ) : null}
      {memory.deleteProposedAt ? (
        <span className="chip st-error">
          <Icon n="trash" />
          {m('st.proposed')}
        </span>
      ) : null}
      {memory.status === 'archived' || memory.status === 'superseded' || memory.status === 'forgotten' ? (
        <span className="chip st-disabled">
          <Icon n="minus" />
          {m(`st.${memory.status}` as MKey)}
        </span>
      ) : null}
    </>
  );
}

export interface Runner {
  pending: boolean;
  message: string | null;
  ok: boolean;
  run: (work: () => Promise<ActionResult>, after?: (result: ActionResult) => void) => void;
}

/** Run a server action and keep its message to show next to the buttons. Refreshes the page on success. */
export function useRunner(): Runner {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<{ message: string | null; ok: boolean }>({ message: null, ok: true });
  return {
    pending,
    message: state.message,
    ok: state.ok,
    run: (work, after) =>
      start(async () => {
        const result = await work();
        setState({ message: result.message, ok: result.ok });
        if (result.ok) router.refresh();
        after?.(result);
      }),
  };
}

export function RunnerMessage({ runner }: { runner: Runner }) {
  if (!runner.message) return null;
  return (
    <span role="status" className={`text-xs ${runner.ok ? 'text-muted-foreground' : 'text-destructive'}`}>
      {runner.message}
    </span>
  );
}

/** Buttons that fit the state of one memory. `compact` is the row version. */
export function MemoryActions({ memory, runner, compact = false }: { memory: MemoryRow; runner: Runner; compact?: boolean }) {
  const m = useMT();
  const size = compact ? 'btn btn-g h-7 px-2' : 'btn';
  const act = (op: BulkOp, confirmText?: string) => () => {
    if (confirmText && !window.confirm(confirmText)) return;
    runner.run(() => memoryBulkAction(op, [memory.id]));
  };
  const live = memory.status === 'active' || memory.status === 'pending';
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {memory.status === 'pending' ? (
        <button type="button" className={size} disabled={runner.pending} onClick={act('approve')}>
          <Icon n="check" />
          {m('approve')}
        </button>
      ) : null}
      {memory.status === 'pending' ? (
        <button type="button" className={size} disabled={runner.pending} onClick={act('reject')}>
          <Icon n="x" />
          {m('reject')}
        </button>
      ) : null}
      {memory.stale && live ? (
        <button type="button" className={size} disabled={runner.pending} onClick={act('still-true')}>
          <Icon n="check" />
          {m('stillTrue')}
        </button>
      ) : null}
      {memory.deleteProposedAt ? (
        <button type="button" className={size} disabled={runner.pending} onClick={act('clear-proposal')}>
          {m('keep')}
        </button>
      ) : null}
      {live ? (
        <button type="button" className={size} disabled={runner.pending} onClick={act(memory.pinned ? 'unpin' : 'pin')} aria-pressed={memory.pinned}>
          <Icon n="flag" />
          {memory.pinned ? m('unpin') : m('pin')}
        </button>
      ) : null}
      {live && !compact ? (
        <button type="button" className={size} disabled={runner.pending} onClick={act('archive')}>
          <Icon n="minus" />
          {m('archive')}
        </button>
      ) : null}
      {!live ? (
        <button type="button" className={size} disabled={runner.pending} onClick={act('restore')}>
          <Icon n="history" />
          {m('restore')}
        </button>
      ) : null}
      {memory.status !== 'forgotten' ? (
        <button type="button" className={size} disabled={runner.pending} onClick={act('forget', m('confirmForget'))}>
          <Icon n="trash" />
          {m('forget')}
        </button>
      ) : null}
      {memory.status === 'forgotten' && !compact ? (
        <button type="button" className="btn btn-d" disabled={runner.pending} onClick={act('delete', m('confirmDelete'))}>
          <Icon n="trash" />
          {m('deleteNow')}
        </button>
      ) : null}
    </span>
  );
}

export function MemoryLink({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <Link className="hover:underline" href={`/memory/${encodeURIComponent(id)}`}>
      {children}
    </Link>
  );
}
