'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { Button } from '@acc/ui/components/button';
import { Label } from '@acc/ui/components/label';
import { Tag } from '@acc/ui/components/tag';
import { FormSelect } from '@/components/acc/form-select';
import { Icon, type IconName } from '@/components/acc/icon';
import { StatusBadge } from '@/components/acc/status-badge';
import { R } from '@/components/acc/redact';
import type { ActionResult } from '@/lib/server/actions';
import { memoryBulkAction, type BulkOp } from '@/lib/memory-actions';
import { useLocale, usePrefs } from '@/lib/prefs';
import type { MemoryRow } from '@acc/db';

/** Shared memory type list (Add/Edit/Import). */
export const MEMORY_TYPES = ['decision', 'fix', 'convention', 'lesson', 'fact'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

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
  return <Tag>{m(`type.${type}` as MKey)}</Tag>;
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
        <StatusBadge kind="primary">
          <Icon n="flag" />
          {m('pinned')}
        </StatusBadge>
      ) : null}
      {memory.status === 'pending' ? (
        <StatusBadge kind="drift">
          <Icon n="alert" />
          {m('st.pending')}
        </StatusBadge>
      ) : null}
      {memory.conflict ? (
        <StatusBadge kind="error">
          <Icon n="alert" />
          {m('st.conflict')}
        </StatusBadge>
      ) : null}
      {memory.stale ? (
        <StatusBadge kind="drift">
          <Icon n="clock" />
          {m('st.stale')}
        </StatusBadge>
      ) : null}
      {memory.deleteProposedAt ? (
        <StatusBadge kind="error">
          <Icon n="trash" />
          {m('st.proposed')}
        </StatusBadge>
      ) : null}
      {memory.status === 'archived' || memory.status === 'superseded' || memory.status === 'forgotten' ? (
        <StatusBadge kind="disabled">
          <Icon n="minus" />
          {m(`st.${memory.status}` as MKey)}
        </StatusBadge>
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
  const act = (op: BulkOp, confirmText?: string) => () => {
    if (confirmText && !window.confirm(confirmText)) return;
    runner.run(() => memoryBulkAction(op, [memory.id]));
  };
  const live = memory.status === 'active' || memory.status === 'pending';
  const variant = compact ? 'ghost' : 'secondary';
  const size = compact ? 'compact' : 'default';
  type Row = { key: string; label: string; icon?: IconName; onClick: () => void; pressed?: boolean; danger?: boolean };
  const rows: Row[] = [];
  if (memory.status === 'pending') {
    rows.push({ key: 'approve', label: m('approve'), icon: 'check', onClick: act('approve') });
    rows.push({ key: 'reject', label: m('reject'), icon: 'x', onClick: act('reject') });
  }
  if (memory.stale && live) rows.push({ key: 'still-true', label: m('stillTrue'), icon: 'check', onClick: act('still-true') });
  if (memory.deleteProposedAt) rows.push({ key: 'keep', label: m('keep'), onClick: act('clear-proposal') });
  if (live) {
    rows.push({
      key: 'pin',
      label: memory.pinned ? m('unpin') : m('pin'),
      icon: 'flag',
      onClick: act(memory.pinned ? 'unpin' : 'pin'),
      pressed: memory.pinned,
    });
  }
  if (live && !compact) rows.push({ key: 'archive', label: m('archive'), icon: 'minus', onClick: act('archive') });
  if (!live) rows.push({ key: 'restore', label: m('restore'), icon: 'history', onClick: act('restore') });
  if (memory.status !== 'forgotten') rows.push({ key: 'forget', label: m('forget'), icon: 'trash', onClick: act('forget', m('confirmForget')) });
  if (memory.status === 'forgotten' && !compact) {
    rows.push({ key: 'delete', label: m('deleteNow'), icon: 'trash', onClick: act('delete', m('confirmDelete')), danger: true });
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {rows.map((row) => (
        <Button
          key={row.key}
          type="button"
          variant={row.danger ? 'destructive' : variant}
          size={size}
          disabled={runner.pending}
          onClick={row.onClick}
          aria-pressed={row.pressed}
        >
          {row.icon ? <Icon n={row.icon} /> : null}
          {row.label}
        </Button>
      ))}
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

/**
 * Shared type / scope / workspace controls for Add and Edit memory forms (audit B8).
 * Callers keep text, reason, pending, and submit chrome outside.
 */
export function MemoryFields({
  type,
  onTypeChange,
  scope,
  onScopeChange,
  workspace,
  onWorkspaceChange,
  repos,
  scopeGlobalLabel,
  scopeRepoLabel,
  typeLabels,
  repoRequired = false,
  trailing,
}: {
  type: string;
  onTypeChange: (value: string) => void;
  scope: 'global' | 'repo' | string;
  onScopeChange: (value: 'global' | 'repo') => void;
  workspace: string;
  onWorkspaceChange: (value: string) => void;
  repos: string[];
  scopeGlobalLabel: string;
  scopeRepoLabel: string;
  typeLabels?: (type: MemoryType) => string;
  repoRequired?: boolean;
  trailing?: ReactNode;
}) {
  const m = useMT();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Label className="text-xs">
        <span className="sr-only">{m('type')}</span>
        <FormSelect
          value={type}
          onValueChange={onTypeChange}
          aria-label={m('type')}
          options={MEMORY_TYPES.map((x) => ({ value: x, label: typeLabels ? typeLabels(x) : m(`type.${x}` as MKey) }))}
        />
      </Label>
      <Label className="text-xs">
        <span className="sr-only">{m('where')}</span>
        <FormSelect
          value={scope}
          onValueChange={(next) => onScopeChange(next as 'global' | 'repo')}
          aria-label={m('where')}
          options={[
            { value: 'global', label: scopeGlobalLabel },
            { value: 'repo', label: scopeRepoLabel },
          ]}
        />
      </Label>
      <Label className="text-xs">
        <span className="sr-only">Repo</span>
        <FormSelect
          value={workspace}
          onValueChange={onWorkspaceChange}
          aria-label="Repo"
          allowEmpty
          emptyLabel="—"
          options={repos.map((id) => ({ value: id, label: id }))}
        />
        {repoRequired ? <span className="sr-only">required when scope is repo</span> : null}
      </Label>
      {trailing}
    </div>
  );
}
