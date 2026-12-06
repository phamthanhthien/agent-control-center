'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Tag } from '@acc/ui/components/tag';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { Textarea } from '@acc/ui/components/textarea';
import { Card } from '@acc/ui/components/card';
import { BackLink } from '@/components/common/back-link';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { RecallList } from '@/components/common/recall-list';
import { UsageSummary } from './memory-usage';
import { Ago, Stamp } from '@/components/common/repo-common';
import { editMemoryAction, mergeMemoryAction, restoreVersionAction } from '@/features/memory/server/actions';
import type { MemoryDetailData, VersionView } from '@/features/memory/server/memory';
import { useLocale } from '@/lib/prefs';
import { MemoryActions, MemoryFields, RunnerMessage, ScopeCell, StateChips, TypeTag, useMT, useRunner, type MKey } from './memory-parts';
import { MemoryLink, MemoryText } from '@/components/common/memory-text';

type Pair = { en: string; vi: string };

const T = {
  edit: { en: 'Edit', vi: 'Sửa' },
  save: { en: 'Save as a new version', vi: 'Lưu thành phiên bản mới' },
  cancel: { en: 'Cancel', vi: 'Huỷ' },
  reason: { en: 'Why (optional)', vi: 'Lý do (không bắt buộc)' },
  scope: { en: 'Scope', vi: 'Phạm vi' },
  global: { en: 'Global', vi: 'Toàn cục' },
  thisRepo: { en: 'One repo', vi: 'Một repo' },
  scores: { en: 'Scores', vi: 'Điểm' },
  strength: { en: 'Strength', vi: 'Độ nhớ' },
  source: { en: 'Created by', vi: 'Tạo bởi' },
  created: { en: 'Created', vi: 'Tạo' },
  lastUsed: { en: 'Last used', vi: 'Dùng lần cuối' },
  never: { en: 'never', vi: 'chưa' },
  sources: { en: 'Sources', vi: 'Nguồn' },
  noSources: { en: 'No session is linked. It was written by hand or imported.', vi: 'Không gắn với phiên nào. Mục này viết tay hoặc nhập vào.' },
  expired: { en: 'session no longer kept', vi: 'phiên đã hết hạn lưu' },
  turn: { en: 'turn', vi: 'lượt' },
  versions: { en: 'Versions', vi: 'Phiên bản' },
  current: { en: 'current', vi: 'hiện tại' },
  restoreVersion: { en: 'Restore this version', vi: 'Khôi phục bản này' },
  entities: { en: 'Entities', vi: 'Thực thể' },
  promotedTo: { en: 'Promoted to a {kind} draft', vi: 'Đã đưa lên bản nháp {kind}' },
  promotedHint: {
    en: 'Switched off until you turn it on in the Library. This memory is archived so it is not loaded twice.',
    vi: 'Đang tắt cho tới khi anh bật trong Thư viện. Mục này được lưu trữ để không nạp hai lần.',
  },
  dismissedPromo: { en: 'Not suggested as a rule or skill again.', vi: 'Không được gợi ý thành rule hoặc skill nữa.' },
  noEntities: {
    en: 'None linked. Scan the repos on the Graph tab to link packages and modules.',
    vi: 'Chưa gắn. Quét repo ở tab Đồ thị để gắn package và module.',
  },
  related: { en: 'Related', vi: 'Liên quan' },
  recalls: { en: 'When it was recalled', vi: 'Lúc được nạp' },
  noRecalls: { en: 'Never recalled yet.', vi: 'Chưa được nạp lần nào.' },
  path: { en: 'Path', vi: 'Đường nạp' },
  merge: { en: 'Merge another memory into this one', vi: 'Gộp mục khác vào mục này' },
  mergeHint: {
    en: 'Its sources and count move here and it is kept as superseded.',
    vi: 'Nguồn và số lần gặp chuyển sang đây, mục kia giữ ở trạng thái bị thay.',
  },
  mergeId: { en: 'Memory id', vi: 'Id mục' },
  mergeGo: { en: 'Merge', vi: 'Gộp' },
  supersededBy: { en: 'Replaced by', vi: 'Bị thay bởi' },
  purgeOn: { en: 'Purged for good on', vi: 'Sẽ bị xoá hẳn vào' },
  all: { en: 'All memories', vi: 'Mọi mục' },
  diff: { en: 'Change', vi: 'Thay đổi' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;
const useT = () => {
  const lang = useLocale();
  return (k: TKey) => T[k][lang] ?? T[k].en;
};

const FORGET_DAYS = 30;

function Diff({ version }: { version: VersionView }) {
  if (!version.diff) return <MemoryText>{version.text}</MemoryText>;
  return (
    <MemoryText>
      {version.diff.map((part, index) =>
        part.added ? (
          <ins key={index} className="rounded-sm bg-diff-add/20 no-underline">
            {part.value}
          </ins>
        ) : part.removed ? (
          <del key={index} className="rounded-sm bg-diff-del/20">
            {part.value}
          </del>
        ) : (
          <span key={index}>{part.value}</span>
        )
      )}
    </MemoryText>
  );
}

function EditForm({ data, onDone }: { data: MemoryDetailData; onDone: () => void }) {
  const t = useT();
  const m = useMT();
  const runner = useRunner();
  const { memory } = data;
  const [text, setText] = useState(memory.text);
  const [type, setType] = useState(memory.type);
  const [scope, setScope] = useState(memory.scope);
  const [workspace, setWorkspace] = useState(memory.originWorkspace ?? '');
  const [reason, setReason] = useState('');
  const changed = text !== memory.text || type !== memory.type || scope !== memory.scope || (scope === 'repo' && workspace !== (memory.originWorkspace ?? ''));
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        runner.run(
          () => editMemoryAction(memory.id, { text, type, scope, workspace: workspace || undefined, reason: reason || undefined }),
          (result) => result.ok && onDone()
        );
      }}
    >
      <Label className="block space-y-1 text-xs">
        <span className="sr-only">{m('text')}</span>
        <Textarea className="h-24 text-[14px]" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} required />
        <span className="mono text-muted-foreground">{text.length}/300</span>
      </Label>
      <MemoryFields
        type={type}
        onTypeChange={(v) => setType(v as typeof type)}
        scope={scope}
        onScopeChange={(v) => setScope(v as typeof scope)}
        workspace={workspace}
        onWorkspaceChange={setWorkspace}
        repos={data.repos}
        scopeGlobalLabel={t('global')}
        scopeRepoLabel={t('thisRepo')}
        typeLabels={(x) => m(`type.${x}` as MKey)}
        repoRequired={scope === 'repo'}
        trailing={
          <Input
            className="min-w-48 flex-1"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('reason')}
            aria-label={t('reason')}
            maxLength={200}
          />
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="default" disabled={runner.pending || !changed || !text.trim()}>
          {t('save')}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('cancel')}
        </Button>
        <RunnerMessage runner={runner} />
      </div>
    </form>
  );
}

export function MemoryDetailView({ data }: { data: MemoryDetailData }) {
  const t = useT();
  const m = useMT();
  const runner = useRunner();
  const mergeRunner = useRunner();
  const versionRunner = useRunner();
  const [editing, setEditing] = useState(false);
  const [mergeId, setMergeId] = useState('');
  const { memory } = data;
  const editable = memory.status !== 'forgotten' && memory.status !== 'superseded';
  const purgeAt = memory.forgottenAt ? new Date(Date.parse(memory.forgottenAt) + FORGET_DAYS * 86_400_000).toISOString().slice(0, 10) : null;
  return (
    <div data-page="memory-detail" className="mx-auto max-w-5xl space-y-4">
      <div>
        <BackLink />
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold">{m(`type.${memory.type}` as MKey)}</h1>
          <span className="mono text-xs text-muted-foreground">{memory.id}</span>
          <StateChips memory={memory} />
        </div>
      </div>

      <Card size="flat" render={<section />} className="space-y-3 p-4" aria-label={m('text')}>
        {editing ? (
          <EditForm data={data} onDone={() => setEditing(false)} />
        ) : (
          <>
            <p className="text-[15px] leading-relaxed">
              <MemoryText>{memory.text}</MemoryText>
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
              <TypeTag type={memory.type} />
              <ScopeCell memory={memory} />
              <span>
                {m('confidence')} <span className="mono">{memory.confidence.toFixed(2)}</span>
              </span>
              <span>
                {t('strength')} <span className="mono">{memory.strength.toFixed(2)}</span>
              </span>
              <span>
                {m('seen')} <span className="mono">{memory.count}×</span>
              </span>
              <span>
                {t('source')} <span className="mono">{memory.originMethod}</span>
              </span>
              <span>
                {t('created')} <Stamp iso={memory.createdAt} />
              </span>
              <span>
                {t('lastUsed')} {memory.lastUsedAt ? <Ago iso={memory.lastUsedAt} nowMs={data.nowMs} /> : t('never')}
              </span>
            </div>
            {memory.supersededBy ? (
              <p className="text-[13px]">
                {t('supersededBy')}{' '}
                <MemoryLink id={memory.supersededBy}>
                  <span className="mono">{memory.supersededBy}</span>
                </MemoryLink>
              </p>
            ) : null}
            {data.promotion?.status === 'promoted' ? (
              <p className="text-[13px]">
                <Icon n="check" /> {t('promotedTo').replace('{kind}', data.promotion.kind ?? '')}:{' '}
                <span className="mono text-xs">{data.promotion.artifactPath}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{t('promotedHint')}</span>
              </p>
            ) : data.promotion?.status === 'dismissed' ? (
              <p className="text-xs text-muted-foreground">{t('dismissedPromo')}</p>
            ) : null}
            {purgeAt ? (
              <p className="text-[13px] text-muted-foreground">
                {t('purgeOn')} {purgeAt}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              {editable ? (
                <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
                  <Icon n="pencil" />
                  {t('edit')}
                </Button>
              ) : null}
              <MemoryActions memory={memory} runner={runner} />
              <RunnerMessage runner={runner} />
            </div>
          </>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="d-versions">
          <div className="border-b px-4 py-3">
            <h2 id="d-versions" className="text-[15px] font-semibold">
              {t('versions')} <span className="mono text-xs font-normal text-muted-foreground">{data.versions.length}</span>
            </h2>
            <RunnerMessage runner={versionRunner} />
          </div>
          <ol className="divide-y">
            {data.versions.map((version) => (
              <li key={version.version} className="space-y-1 px-4 py-3 text-[13px]">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="mono font-medium text-foreground">v{version.version}</span>
                  {version.version === memory.version ? <Tag>{t('current')}</Tag> : null}
                  <span>{version.changedBy}</span>
                  <Stamp iso={version.createdAt} />
                  {version.reason ? <span>· {version.reason}</span> : null}
                </div>
                <p className="leading-snug">
                  <Diff version={version} />
                </p>
                {version.version !== memory.version && editable ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="compact"
                    disabled={versionRunner.pending}
                    onClick={() => versionRunner.run(() => restoreVersionAction(memory.id, version.version))}
                  >
                    <Icon n="history" />
                    {t('restoreVersion')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ol>
        </Card>

        <div className="space-y-4">
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="d-sources">
            <div className="border-b px-4 py-3">
              <h2 id="d-sources" className="text-[15px] font-semibold">
                {t('sources')} <span className="mono text-xs font-normal text-muted-foreground">{data.sources.length}</span>
              </h2>
            </div>
            {data.sources.length === 0 ? (
              <p className="px-4 py-3 text-[13px] text-muted-foreground">{t('noSources')}</p>
            ) : (
              <ul className="divide-y text-[13px]">
                {data.sources.map((source) => (
                  <li key={source.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                    <Tag>{source.method}</Tag>
                    {source.session && source.sessionId ? (
                      <Link className="mono text-xs hover:underline" href={`/sessions/${encodeURIComponent(source.sessionId)}`}>
                        {source.session.targetId} · {source.sessionId.slice(0, 8)}
                        {source.turnIndex === null ? '' : ` · ${t('turn')} ${source.turnIndex}`}
                      </Link>
                    ) : source.expired ? (
                      <span className="text-xs text-muted-foreground">{t('expired')}</span>
                    ) : null}
                    <span className="ml-auto text-xs text-muted-foreground">
                      <Ago iso={source.createdAt} nowMs={data.nowMs} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="d-entities">
            <div className="border-b px-4 py-3">
              <h2 id="d-entities" className="text-[15px] font-semibold">
                {t('entities')}
              </h2>
            </div>
            {data.entities.length === 0 ? (
              <p className="px-4 py-3 text-[13px] text-muted-foreground">{t('noEntities')}</p>
            ) : (
              <p className="flex flex-wrap gap-1.5 px-4 py-3">
                {data.entities.map((entity) => (
                  <Tag key={entity.id} title={entity.kind}>
                    {entity.kind} · <span className="mono">{entity.name}</span>
                  </Tag>
                ))}
              </p>
            )}
          </Card>

          {editable ? (
            <Card size="flat" render={<section />} className="space-y-2 p-4" aria-labelledby="d-merge">
              <h2 id="d-merge" className="text-[15px] font-semibold">
                {t('merge')}
              </h2>
              <p className="text-xs text-muted-foreground">{t('mergeHint')}</p>
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  mergeRunner.run(
                    () => mergeMemoryAction(memory.id, mergeId.trim()),
                    (result) => result.ok && setMergeId('')
                  );
                }}
              >
                <Input
                  className="mono flex-1"
                  list="related-ids"
                  value={mergeId}
                  onChange={(e) => setMergeId(e.target.value)}
                  placeholder={t('mergeId')}
                  aria-label={t('mergeId')}
                />
                <datalist id="related-ids">
                  {data.related.map((item) => (
                    <option key={item.id} value={item.id} />
                  ))}
                </datalist>
                <Button type="submit" variant="secondary" disabled={mergeRunner.pending || mergeId.trim().length < 6}>
                  {t('mergeGo')}
                </Button>
                <RunnerMessage runner={mergeRunner} />
              </form>
            </Card>
          ) : null}
        </div>
      </div>

      {data.related.length > 0 ? (
        <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="d-related">
          <div className="border-b px-4 py-3">
            <h2 id="d-related" className="text-[15px] font-semibold">
              {t('related')}
            </h2>
          </div>
          <ul className="divide-y text-[13px]">
            {data.related.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-2">
                <TypeTag type={item.type} />
                <span className="min-w-0 flex-1 truncate">
                  <MemoryLink id={item.id}>
                    <MemoryText>{item.text}</MemoryText>
                  </MemoryLink>
                </span>
                <span className="mono text-xs text-muted-foreground">
                  <R kind="repo">{item.originWorkspace ?? m('scope.global')}</R>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <UsageSummary id="d-usage" usage={data.usage} sessions={data.recallSessions} nowMs={data.nowMs} />
      <RecallList
        id="d-recalls"
        title={t('recalls')}
        empty={t('noRecalls')}
        total={data.recallCount}
        nowMs={data.nowMs}
        items={data.recalls.map((recall) => ({
          id: recall.id,
          createdAt: recall.createdAt,
          path: recall.path,
          rank: recall.rank,
          score: recall.score,
          sessionId: recall.sessionId,
        }))}
      />
      <p className="text-xs text-muted-foreground">
        <Link className="hover:underline" href="/memory">
          {t('all')}
        </Link>
      </p>
    </div>
  );
}
