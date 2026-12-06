'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Textarea } from '@acc/ui/components/textarea';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import { Icon } from '@/components/common/icon';
import { StatusBadge } from '@/components/common/status-badge';
import { StatusSwitch } from '@/components/common/status-switch';
import { Ago } from '@/components/common/repo-common';
import { scanGraphAction, setMemorySwitchAction, setProfileAction } from '@/features/memory/server/actions';
import type { RepoMemoryData } from '@/features/memory/server/memory';
import { useLocale } from '@/lib/prefs';
import { GraphPanel } from './memory-graph';
import { RecallTable } from './memory-view';
import { MemoryActions, RunnerMessage, ScopeCell, StateChips, TypeTag, useMT, useRunner } from './memory-parts';
import { MemoryLink, MemoryText } from '@/components/common/memory-text';

/* Repo page > Memory tab (docs/spec-memory.md §8.1): what an agent working in this repo sees. Quick view and quick edit, not a separate store. */

type Pair = { en: string; vi: string };

const T = {
  hint: {
    en: 'What an agent sees when it works in this repo: this repo’s memories plus the global ones.',
    vi: 'Những gì agent thấy khi làm việc ở repo này: mục của repo cùng các mục toàn cục.',
  },
  on: { en: 'Memory for this repo', vi: 'Trí nhớ cho repo này' },
  onHint: {
    en: 'Off stops extraction and recall here. Global memories from other repos are not recalled here either.',
    vi: 'Tắt thì không rút trích và không nạp ở repo này. Mục toàn cục từ repo khác cũng không được nạp vào đây.',
  },
  inject: { en: 'Inject at session start', vi: 'Nạp đầu phiên' },
  injectHint: { en: 'Puts the profile and the top memories into a new session.', vi: 'Đưa hồ sơ và các mục hàng đầu vào phiên mới.' },
  profile: { en: 'Project profile', vi: 'Hồ sơ project' },
  noProfile: { en: 'No profile yet. Scan to build one from the code.', vi: 'Chưa có hồ sơ. Quét để tạo từ code.' },
  manual: { en: 'Written by hand', vi: 'Viết tay' },
  edit: { en: 'Edit', vi: 'Sửa' },
  save: { en: 'Save', vi: 'Lưu' },
  cancel: { en: 'Cancel', vi: 'Huỷ' },
  clear: { en: 'Back to generated', vi: 'Về bản tự sinh' },
  scan: { en: 'Scan code', vi: 'Quét code' },
  profileHint: {
    en: 'At most 500 bytes. A hand-written profile is kept when the code is scanned again.',
    vi: 'Tối đa 500 byte. Hồ sơ viết tay được giữ khi quét code lại.',
  },
  memories: { en: 'Memories', vi: 'Mục trí nhớ' },
  empty: { en: 'No memories for this repo yet.', vi: 'Repo này chưa có mục nào.' },
  openAll: { en: 'Open in Memory', vi: 'Mở trong Trí nhớ' },
  more: { en: 'Showing {n} of {total}.', vi: 'Hiện {n} trên {total}.' },
  recent: { en: 'Recently recalled', vi: 'Nạp gần đây' },
  review: { en: 'to review', vi: 'chờ duyệt' },
  graph: { en: 'Graph', vi: 'Đồ thị' },
  graphHint: {
    en: 'This repo, what it shares with other repos, and the memories that name its packages and libraries.',
    vi: 'Repo này, những gì nó dùng chung với repo khác và các mục trí nhớ nhắc tới package, thư viện của nó.',
  },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;
const useT = () => {
  const lang = useLocale();
  return (k: TKey) => T[k][lang] ?? T[k].en;
};

function Switch({ workspace, field, on, label, hint }: { workspace: string; field: 'enabled' | 'inject'; on: boolean; label: string; hint: string }) {
  const runner = useRunner();
  return (
    <div className="flex items-start gap-3">
      <StatusSwitch
        className="mt-0.5"
        checked={on}
        aria-label={label}
        disabled={runner.pending}
        onCheckedChange={(next) => runner.run(() => setMemorySwitchAction(workspace, field, next))}
      />
      <div>
        <p className="text-[13px] font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
        <RunnerMessage runner={runner} />
      </div>
    </div>
  );
}

function Profile({ data }: { data: RepoMemoryData }) {
  const t = useT();
  const runner = useRunner();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(data.profile ?? '');
  const bytes = new TextEncoder().encode(text).length;
  return (
    <Card size="flat" render={<section />} className="space-y-3 p-4" aria-labelledby="rm-profile">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="rm-profile" className="text-[15px] font-semibold">
          {t('profile')}
        </h2>
        {data.profileManual ? <Tag>{t('manual')}</Tag> : null}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" disabled={runner.pending} onClick={() => runner.run(() => scanGraphAction())}>
            <Icon n="refresh" />
            {t('scan')}
          </Button>
          {!editing ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setText(data.profile ?? '');
                setEditing(true);
              }}
            >
              <Icon n="pencil" />
              {t('edit')}
            </Button>
          ) : null}
        </span>
      </div>
      {editing ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            runner.run(
              () => setProfileAction(data.workspace, text),
              (result) => result.ok && setEditing(false)
            );
          }}
        >
          <Textarea className="mono h-28 text-xs" value={text} onChange={(e) => setText(e.target.value)} aria-label={t('profile')} />
          <p className="text-xs text-muted-foreground">
            {t('profileHint')} <span className="mono">{bytes}/500</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="default" disabled={runner.pending || bytes > 500}>
              {t('save')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              {t('cancel')}
            </Button>
            {data.profileManual ? (
              <Button
                type="button"
                variant="ghost"
                disabled={runner.pending}
                onClick={() =>
                  runner.run(
                    () => setProfileAction(data.workspace, null),
                    (result) => result.ok && setEditing(false)
                  )
                }
              >
                {t('clear')}
              </Button>
            ) : null}
          </div>
        </form>
      ) : data.profile ? (
        <pre className="mono text-xs whitespace-pre-wrap">
          <MemoryText>{data.profile}</MemoryText>
        </pre>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t('noProfile')}</p>
      )}
      <RunnerMessage runner={runner} />
    </Card>
  );
}

export function RepoMemoryTab({ data }: { data: RepoMemoryData }) {
  const t = useT();
  const m = useMT();
  const runner = useRunner();
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted-foreground">{t('hint')}</p>
      <Card size="flat" className="grid gap-4 p-4 md:grid-cols-2">
        <Switch workspace={data.workspace} field="enabled" on={data.settings.enabled} label={t('on')} hint={t('onHint')} />
        <Switch workspace={data.workspace} field="inject" on={data.settings.inject} label={t('inject')} hint={t('injectHint')} />
      </Card>
      <Profile key={`${data.profile ?? ''}|${data.profileManual ?? ''}`} data={data} />
      <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="rm-list">
        <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
          <h2 id="rm-list" className="text-[15px] font-semibold">
            {t('memories')} <span className="mono text-xs font-normal text-muted-foreground">{data.total}</span>
          </h2>
          {data.counts.review > 0 ? (
            <StatusBadge kind="drift">
              {data.counts.review} {t('review')}
            </StatusBadge>
          ) : null}
          <RunnerMessage runner={runner} />
          <Button render={<Link href={`/memory?repo=${encodeURIComponent(data.workspace)}`} />} nativeButton={false} variant="secondary" className="ml-auto">
            {t('openAll')}
          </Button>
        </div>
        {data.rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('empty')}</p>
        ) : (
          <ul className="divide-y">
            {data.rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-start gap-3 px-4 py-2.5">
                <TypeTag type={row.type} />
                <div className="min-w-0 flex-1 text-[13px] leading-snug">
                  <MemoryLink id={row.id}>
                    <MemoryText>{row.text}</MemoryText>
                  </MemoryLink>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <ScopeCell memory={row} />
                    <span className="mono">{row.confidence.toFixed(2)}</span>
                    <Ago iso={row.updatedAt} nowMs={data.nowMs} />
                    <StateChips memory={row} />
                  </div>
                </div>
                <MemoryActions memory={row} runner={runner} compact />
              </li>
            ))}
          </ul>
        )}
        {data.total > data.rows.length ? (
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            {t('more').replace('{n}', String(data.rows.length)).replace('{total}', String(data.total))}
          </p>
        ) : null}
      </Card>
      {data.graph.nodes.length > 0 ? (
        <section className="space-y-2" aria-labelledby="rm-graph">
          <div>
            <h2 id="rm-graph" className="text-[15px] font-semibold">
              {t('graph')}
            </h2>
            <p className="text-xs text-muted-foreground">{t('graphHint')}</p>
          </div>
          <GraphPanel map={data.graph} repo={data.workspace} />
        </section>
      ) : null}
      {data.recalls.length > 0 ? (
        <section className="space-y-2" aria-labelledby="rm-recent">
          <h2 id="rm-recent" className="text-[15px] font-semibold">
            {t('recent')}
          </h2>
          <RecallTable rows={data.recalls} nowMs={data.nowMs} />
        </section>
      ) : null}
      <span className="sr-only">{m('title')}</span>
    </div>
  );
}
