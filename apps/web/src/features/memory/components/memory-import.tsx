'use client';

import { useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Tag } from '@acc/ui/components/tag';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { Textarea } from '@acc/ui/components/textarea';
import { Card } from '@acc/ui/components/card';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { commitImportAction, previewImportAction, type ImportPreview } from '@/features/memory/server/actions';
import { useLocale } from '@/lib/prefs';
import { MEMORY_TYPES, RunnerMessage, useRunner, type MemoryType } from './memory-parts';
import { MemoryText } from '@/components/common/memory-text';

/* Import and export (docs/spec-memory.md §8.3, §8.4). Import always shows a preview first; nothing is written until Import. */

type Pair = { en: string; vi: string };

const T = {
  import: { en: 'Import', vi: 'Nhập' },
  export: { en: 'Export', vi: 'Xuất' },
  importHint: {
    en: 'Markdown bullets, an ACC export (JSON), an agentmemory export, or the AGENTS.md, rules and steering of a repo. Repeats are merged, not added twice.',
    vi: 'Gạch đầu dòng Markdown, file export của ACC (JSON), file export của agentmemory, hoặc AGENTS.md, rule và steering của một repo. Trùng thì gộp, không thêm hai lần.',
  },
  file: { en: 'File', vi: 'File' },
  paste: { en: 'Or paste text', vi: 'Hoặc dán nội dung' },
  format: { en: 'Format', vi: 'Định dạng' },
  auto: { en: 'Detect', vi: 'Tự nhận' },
  repoFiles: { en: 'Repo rule files', vi: 'File rule của repo' },
  scope: { en: 'Scope', vi: 'Phạm vi' },
  global: { en: 'Global', vi: 'Toàn cục' },
  repo: { en: 'Repo', vi: 'Repo' },
  type: { en: 'Default type', vi: 'Loại mặc định' },
  fromRepo: { en: 'Repo', vi: 'Repo' },
  none: { en: '—', vi: '—' },
  preview: { en: 'Preview', vi: 'Xem trước' },
  doImport: { en: 'Import', vi: 'Nhập' },
  create: { en: 'to add', vi: 'sẽ thêm' },
  merge: { en: 'already known', vi: 'đã biết' },
  skip: { en: 'skipped', vi: 'bỏ qua' },
  more: { en: 'Showing the first {n}.', vi: 'Hiện {n} mục đầu.' },
  needRepo: { en: 'Pick a repo for repo-scope memories.', vi: 'Chọn repo cho mục phạm vi repo.' },
  exportHint: {
    en: 'JSON keeps versions, sources and scores and imports back as it was. Markdown is for reading. Forgotten memories are never exported.',
    vi: 'JSON giữ phiên bản, nguồn và điểm, nhập lại được y nguyên. Markdown để đọc. Mục đã quên không bao giờ được xuất.',
  },
  allRepos: { en: 'All repos', vi: 'Mọi repo' },
  withArchived: { en: 'Include archived', vi: 'Gồm cả lưu trữ' },
} satisfies Record<string, Pair>;

const ACTION_MARK: Record<string, string> = { create: '+', merge: '=', skip: '–' };

export function ImportPanel({ repos, currentRepo }: { repos: string[]; currentRepo?: string }) {
  const lang = useLocale();
  const t = (k: keyof typeof T) => T[k][lang] ?? T[k].en;
  const runner = useRunner();
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [format, setFormat] = useState<'' | 'markdown' | 'acc-json' | 'agentmemory' | 'repo'>('');
  const [scope, setScope] = useState<'global' | 'repo'>(currentRepo ? 'repo' : 'global');
  const [type, setType] = useState('');
  const [workspace, setWorkspace] = useState(currentRepo ?? '');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const input = () => ({
    content,
    fileName,
    format: format || undefined,
    scope,
    type: (type || undefined) as MemoryType | undefined,
    workspace: workspace || undefined,
  });
  const ready = format === 'repo' ? Boolean(workspace) : content.trim().length > 0;
  const importable = preview ? preview.counts.create + preview.counts.merge > 0 : false;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setContent(await file.text());
    setPreview(null);
  };

  return (
    <Card size="flat" className="space-y-3 p-4" role="region" aria-label={t('import')}>
      <p className="text-[13px] text-muted-foreground">{t('importHint')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <Label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('file')}</span>
          <Input type="file" accept=".md,.markdown,.txt,.json" className="h-auto py-1" onChange={(e) => void onFile(e.target.files?.[0])} />
        </Label>
        <Label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('format')}</span>
          <FormSelect
            value={format}
            onValueChange={(v) => {
              setFormat(v as typeof format);
              setPreview(null);
            }}
            allowEmpty
            emptyLabel={t('auto')}
            aria-label={t('format')}
            options={[
              { value: 'markdown', label: 'Markdown' },
              { value: 'acc-json', label: 'ACC JSON' },
              { value: 'agentmemory', label: 'agentmemory' },
              { value: 'repo', label: t('repoFiles') },
            ]}
          />
        </Label>
        <Label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('scope')}</span>
          <FormSelect
            value={scope}
            onValueChange={(v) => setScope(v as 'global' | 'repo')}
            aria-label={t('scope')}
            options={[
              { value: 'global', label: t('global') },
              { value: 'repo', label: t('repo') },
            ]}
          />
        </Label>
        <Label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('fromRepo')}</span>
          <FormSelect
            value={workspace}
            onValueChange={setWorkspace}
            allowEmpty
            emptyLabel={t('none')}
            aria-label={t('fromRepo')}
            options={repos.map((id) => ({ value: id, label: id }))}
          />
        </Label>
        <Label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('type')}</span>
          <FormSelect
            value={type}
            onValueChange={setType}
            allowEmpty
            emptyLabel={t('auto')}
            aria-label={t('type')}
            options={MEMORY_TYPES.map((item) => ({ value: item, label: item }))}
          />
        </Label>
      </div>
      {format !== 'repo' ? (
        <Label className="block space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('paste')}</span>
          <Textarea
            className="mono h-28"
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setFileName(undefined);
              setPreview(null);
            }}
            spellCheck={false}
          />
        </Label>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={!ready || runner.pending}
          onClick={() =>
            runner.run(async () => {
              const result = await previewImportAction(input());
              setPreview(result.preview ?? null);
              setError(result.ok ? null : result.message);
              return result;
            })
          }
        >
          <Icon n="eye" />
          {t('preview')}
        </Button>
        <Button
          type="button"
          variant="default"
          disabled={!importable || runner.pending}
          onClick={() =>
            runner.run(
              () => commitImportAction(input()),
              (result) => {
                if (result.ok) {
                  setPreview(null);
                  setContent('');
                  setFileName(undefined);
                }
              }
            )
          }
        >
          <Icon n="download" />
          {t('doImport')}
        </Button>
        <RunnerMessage runner={runner} />
        {error ? <span className="text-xs text-destructive">{error}</span> : null}
      </div>
      {preview ? (
        <div className="space-y-2">
          <p className="text-[13px]">
            <b>{preview.format}</b> · {preview.counts.create} {t('create')} · {preview.counts.merge} {t('merge')} · {preview.counts.skip} {t('skip')}
          </p>
          {preview.warnings.map((warning) => (
            <p key={warning} className="text-xs text-muted-foreground">
              {warning}
            </p>
          ))}
          <ul className="max-h-72 divide-y overflow-auto rounded-md border text-[13px]">
            {preview.items.map((item, index) => (
              <li key={index} className="flex items-start gap-2 px-3 py-1.5">
                <span className="mono w-4 text-muted-foreground" aria-label={item.action}>
                  {ACTION_MARK[item.action]}
                </span>
                <Tag>{item.type}</Tag>
                <span className="min-w-0 flex-1">
                  <MemoryText>{item.text}</MemoryText>
                  {item.reason ? <span className="text-xs text-muted-foreground"> ({item.reason})</span> : null}
                </span>
                {item.workspace ? (
                  <span className="mono text-xs text-muted-foreground">
                    <R kind="repo">{item.workspace}</R>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {preview.shown < preview.counts.create + preview.counts.merge + preview.counts.skip ? (
            <p className="text-xs text-muted-foreground">{t('more').replace('{n}', String(preview.shown))}</p>
          ) : null}
          {scope === 'repo' && !workspace && format !== 'acc-json' && format !== 'agentmemory' ? (
            <p className="text-xs text-destructive">{t('needRepo')}</p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

export function ExportPanel({ repos }: { repos: string[] }) {
  const lang = useLocale();
  const t = (k: keyof typeof T) => T[k][lang] ?? T[k].en;
  const [repo, setRepo] = useState('');
  const [all, setAll] = useState(false);
  const query = (format: 'json' | 'md') => `/api/memory/export?format=${format}${repo ? `&repo=${encodeURIComponent(repo)}` : ''}${all ? '&all=1' : ''}`;
  return (
    <Card size="flat" className="space-y-3 p-4" role="region" aria-label={t('export')}>
      <p className="text-[13px] text-muted-foreground">{t('exportHint')}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Label className="sr-only" htmlFor="export-repo">
          {t('fromRepo')}
        </Label>
        <FormSelect
          id="export-repo"
          value={repo}
          onValueChange={setRepo}
          allowEmpty
          emptyLabel={t('allRepos')}
          aria-label={t('fromRepo')}
          options={repos.map((id) => ({ value: id, label: id }))}
        />
        <Label className="inline-flex items-center gap-2 text-[13px]">
          <Checkbox checked={all} onCheckedChange={(checked) => setAll(checked === true)} />
          {t('withArchived')}
        </Label>
        <Button render={<a href={query('json')} download />} nativeButton={false} variant="secondary">
          <Icon n="download" />
          JSON
        </Button>
        <Button render={<a href={query('md')} download />} nativeButton={false} variant="secondary">
          <Icon n="download" />
          Markdown
        </Button>
      </div>
    </Card>
  );
}
