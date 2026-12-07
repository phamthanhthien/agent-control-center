'use client';

import Link from 'next/link';
import { Badge } from '@acc/ui/components/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@acc/ui/components/card';
import { Ago, useAgoText } from '@/components/common/repo-common';
import { MemoryLink, MemoryText } from '@/components/common/memory-text';
import { useLocale } from '@/lib/prefs';

/*
 * What agents did with a memory (docs/spec-memory.md §6.4), shared by the memory list, the memory detail page and the
 * "Used by agents" view. A recall means ACC handed the memory to a session (session start, first prompt, resume_context) or
 * the agent searched for it; it does not prove the agent acted on it.
 */

type Pair = { en: string; vi: string };

const PATHS: Record<string, Pair> = {
  'hook-start': { en: 'Session start', vi: 'Đầu phiên' },
  'hook-prompt': { en: 'First prompt', vi: 'Prompt đầu' },
  'mcp-search': { en: 'Agent search', vi: 'Agent tìm' },
  resume_context: { en: 'resume_context', vi: 'resume_context' },
};

const T = {
  never: { en: 'never recalled', vi: 'chưa được nạp' },
  neverShort: { en: 'never', vi: 'chưa' },
  seenTip: { en: 'Seen', vi: 'Gặp' },
  recalledTip: { en: 'recalled', vi: 'được nạp' },
  lastTip: { en: 'last', vi: 'gần nhất' },
  recalls: { en: 'Recalls', vi: 'Lượt nạp' },
  last: { en: 'Last recalled', vi: 'Nạp gần nhất' },
  sessions: { en: 'Sessions', vi: 'Số phiên' },
  sessionsShort: { en: 'sess.', vi: 'phiên' },
  usedTitle: { en: 'Used by agents', vi: 'Agent đã dùng' },
  usedHint: {
    en: 'Active memories by how often agents were handed them. Nothing is archived automatically.',
    vi: 'Các mục đã duyệt, xếp theo số lần agent được nạp. Không có mục nào tự động bị lưu trữ.',
  },
  recalled: { en: 'Recalled', vi: 'Đã được nạp' },
  neverTitle: { en: 'Never recalled (candidates to archive)', vi: 'Chưa từng được nạp (có thể lưu trữ)' },
  emptyRecalled: { en: 'No active memory was recalled yet.', vi: 'Chưa có mục đã duyệt nào được nạp.' },
  emptyNever: { en: 'Every active memory was recalled at least once.', vi: 'Mọi mục đã duyệt đều được nạp ít nhất một lần.' },
  summary: { en: 'How agents used it', vi: 'Agent đã dùng thế nào' },
  noSessions: { en: 'No session was handed this memory.', vi: 'Chưa phiên nào được nạp mục này.' },
  times: { en: '×', vi: ' lần' },
} satisfies Record<string, Pair>;

export interface UsageView {
  total: number;
  lastAt: string | null;
  sessions: number;
  byPath: Record<string, number>;
}

export interface UsageSessionView {
  sessionId: string;
  count: number;
  lastAt: string;
  paths: string[];
}

function useT() {
  const lang = useLocale();
  return {
    t: (key: keyof typeof T): string => T[key][lang] ?? T[key].en,
    path: (value: string): string => (PATHS[value] ? PATHS[value][lang] : value),
  };
}

function PathBadges({ byPath }: { byPath: Record<string, number> }) {
  const { path } = useT();
  const used = Object.entries(byPath).filter(([, count]) => count > 0);
  if (used.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {used.map(([name, count]) => (
        <Badge key={name} variant="outline">
          {path(name)} · {count}
        </Badge>
      ))}
    </span>
  );
}

/** One table cell: how often and when last. */
export function UsageCell({ usage, nowMs }: { usage?: UsageView; nowMs: number }) {
  const { t } = useT();
  if (!usage || usage.total === 0) return <span className="text-xs text-muted-foreground">{t('never')}</span>;
  return (
    <span className="flex flex-col items-end gap-0.5 text-xs">
      <span className="mono">
        {usage.total}
        {t('times')} · {usage.sessions} {t('sessionsShort')}
      </span>
      {usage.lastAt ? <Ago iso={usage.lastAt} nowMs={nowMs} className="text-muted-foreground" /> : null}
    </span>
  );
}

/** One compact line for tables: `8× · 4 sess.` or `1× · never`. The tooltip has the totals and the last recall. */
export function SeenRecalledCell({ seen, usage, nowMs }: { seen: number; usage?: UsageView; nowMs: number }) {
  const { t } = useT();
  const ago = useAgoText();
  const used = usage && usage.total > 0;
  const tip = used
    ? `${t('seenTip')} ${seen}× · ${t('recalledTip')} ${usage.total}× / ${usage.sessions} ${t('sessionsShort')}${usage.lastAt ? ` · ${t('lastTip')} ${ago(usage.lastAt, nowMs)}` : ''}`
    : `${t('seenTip')} ${seen}× · ${t('never')}`;
  return (
    <span className="mono text-xs whitespace-nowrap tabular-nums" title={tip}>
      {seen}× · {used ? `${usage.sessions} ${t('sessionsShort')}` : <span className="text-muted-foreground">{t('neverShort')}</span>}
    </span>
  );
}

/** Memory detail: totals, path breakdown and the sessions that were handed the memory. */
export function UsageSummary({ usage, sessions, nowMs, id }: { usage: UsageView; sessions: UsageSessionView[]; nowMs: number; id?: string }) {
  const { t, path } = useT();
  return (
    <Card aria-labelledby={id} data-slot="memory-usage">
      <CardHeader className="border-b">
        <CardTitle>
          <h2 id={id} className="text-[15px] font-semibold">
            {t('summary')}
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-[13px]">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
          <dt className="text-muted-foreground">{t('recalls')}</dt>
          <dd className="mono">{usage.total}</dd>
          <dt className="text-muted-foreground">{t('last')}</dt>
          <dd>{usage.lastAt ? <Ago iso={usage.lastAt} nowMs={nowMs} /> : '—'}</dd>
          <dt className="text-muted-foreground">{t('sessions')}</dt>
          <dd className="mono">{usage.sessions}</dd>
        </dl>
        <PathBadges byPath={usage.byPath} />
        {sessions.length === 0 ? (
          <p className="text-muted-foreground">{t('noSessions')}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {sessions.map((item) => (
              <li key={item.sessionId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
                <Link className="mono text-xs hover:underline" href={`/sessions/${encodeURIComponent(item.sessionId)}`}>
                  {item.sessionId.slice(0, 8)}
                </Link>
                <Ago iso={item.lastAt} nowMs={nowMs} className="text-muted-foreground" />
                <span className="mono text-xs">
                  {item.count}
                  {t('times')}
                </span>
                <span className="flex flex-wrap gap-1">
                  {item.paths.map((name) => (
                    <Badge key={name} variant="outline">
                      {path(name)}
                    </Badge>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export interface UsedRow {
  id: string;
  text: string;
  type: string;
  usage: UsageView;
}

function UsedList({
  rows,
  nowMs,
  empty,
  title,
  id,
  description,
}: {
  rows: UsedRow[];
  nowMs: number;
  empty: string;
  title: string;
  id: string;
  description?: string;
}) {
  return (
    <Card aria-labelledby={id} data-slot="used-by-agents">
      <CardHeader className="border-b">
        <CardTitle>
          <h2 id={id} className="flex items-center gap-2 text-[15px] font-semibold">
            {title}
            <Badge variant="secondary" className="tabular-nums">
              {rows.length}
            </Badge>
          </h2>
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="px-0">
        {rows.length === 0 ? (
          <p className="px-4 text-[13px] text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y text-[13px]">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                <Badge variant="secondary" className="shrink-0">
                  {row.type}
                </Badge>
                <span className="min-w-0 flex-1 basis-64 truncate">
                  <MemoryLink id={row.id}>
                    <MemoryText>{row.text}</MemoryText>
                  </MemoryLink>
                </span>
                <PathBadges byPath={row.usage.byPath} />
                <span className="ml-auto flex items-center gap-3">
                  <UsageCell usage={row.usage} nowMs={nowMs} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Recall log tab: the active memories agents were handed often, and the ones never handed out. */
export function UsedByAgents({ recalled, neverRecalled, nowMs }: { recalled: UsedRow[]; neverRecalled: UsedRow[]; nowMs: number }) {
  const { t } = useT();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <UsedList
        id="ub-recalled"
        title={`${t('usedTitle')} · ${t('recalled')}`}
        description={t('usedHint')}
        rows={recalled}
        nowMs={nowMs}
        empty={t('emptyRecalled')}
      />
      <UsedList id="ub-never" title={t('neverTitle')} rows={neverRecalled} nowMs={nowMs} empty={t('emptyNever')} />
    </div>
  );
}
