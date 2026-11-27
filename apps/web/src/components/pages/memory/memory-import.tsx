'use client';

import { useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Tag } from '@acc/ui/components/tag';
import { Input } from '@acc/ui/components/input';
import { Textarea } from '@acc/ui/components/textarea';
import { Icon } from '@/components/acc/icon';
import { R } from '@/components/acc/redact';
import { commitImportAction, previewImportAction, type ImportPreview } from '@/lib/memory-actions';
import { useLocale } from '@/lib/prefs';
import { MemoryText, RunnerMessage, useRunner } from './memory-parts';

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

const TYPES = ['decision', 'fix', 'convention', 'lesson', 'fact'] as const;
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
    type: (type || undefined) as (typeof TYPES)[number] | undefined,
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
    <div className="card space-y-3 p-4" role="region" aria-label={t('import')}>
      <p className="text-[13px] text-muted-foreground">{t('importHint')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('file')}</span>
          <Input type="file" accept=".md,.markdown,.txt,.json" className="h-auto py-1" onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('format')}</span>
          <select
            className="inp"
            value={format}
            onChange={(e) => {
              setFormat(e.target.value as typeof format);
              setPreview(null);
            }}
          >
            <option value="">{t('auto')}</option>
            <option value="markdown">Markdown</option>
            <option value="acc-json">ACC JSON</option>
            <option value="agentmemory">agentmemory</option>
            <option value="repo">{t('repoFiles')}</option>
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('scope')}</span>
          <select className="inp" value={scope} onChange={(e) => setScope(e.target.value as 'global' | 'repo')}>
            <option value="global">{t('global')}</option>
            <option value="repo">{t('repo')}</option>
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('fromRepo')}</span>
          <select className="inp" value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
            <option value="">{t('none')}</option>
            {repos.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="block text-muted-foreground">{t('type')}</span>
          <select className="inp" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{t('auto')}</option>
            {TYPES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </div>
      {format !== 'repo' ? (
        <label className="block space-y-1 text-xs">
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
        </label>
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
    </div>
  );
}

export function ExportPanel({ repos }: { repos: string[] }) {
  const lang = useLocale();
  const t = (k: keyof typeof T) => T[k][lang] ?? T[k].en;
  const [repo, setRepo] = useState('');
  const [all, setAll] = useState(false);
  const query = (format: 'json' | 'md') => `/api/memory/export?format=${format}${repo ? `&repo=${encodeURIComponent(repo)}` : ''}${all ? '&all=1' : ''}`;
  return (
    <div className="card space-y-3 p-4" role="region" aria-label={t('export')}>
      <p className="text-[13px] text-muted-foreground">{t('exportHint')}</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="sr-only" htmlFor="export-repo">
          {t('fromRepo')}
        </label>
        <select id="export-repo" className="inp" value={repo} onChange={(e) => setRepo(e.target.value)}>
          <option value="">{t('allRepos')}</option>
          {repos.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
        <label className="inline-flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          {t('withArchived')}
        </label>
        <Button render={<a href={query('json')} download />} nativeButton={false} variant="secondary">
          <Icon n="download" />
          JSON
        </Button>
        <Button render={<a href={query('md')} download />} nativeButton={false} variant="secondary">
          <Icon n="download" />
          Markdown
        </Button>
      </div>
    </div>
  );
}
