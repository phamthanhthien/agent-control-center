import { AppLink as Link } from '@/components/common/AppLink';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Ago } from './RepoCommon';
import { MemoryLink, MemoryText } from './MemoryText';
import { useLocale } from '@/hooks/usePrefs';
import type { RecallLogRow } from '@/services/api/types';

/*
 * A list of memory recalls: when a memory was handed to a session, by which path, at which rank.
 * Used on the session page ("Memory loaded") and on the memory detail page ("When it was recalled"), so both read the same way.
 */

type Pair = { en: string; vi: string };

const PATHS: Record<string, Pair> = {
  'hook-start': { en: 'Session start', vi: 'Đầu phiên' },
  'hook-prompt': { en: 'First prompt', vi: 'Prompt đầu' },
  'mcp-search': { en: 'Agent search', vi: 'Agent tìm' },
  resume_context: { en: 'resume_context', vi: 'resume_context' },
};

const T = {
  rank: { en: 'rank', vi: 'hạng' },
  score: { en: 'score', vi: 'điểm' },
  session: { en: 'session', vi: 'phiên' },
  noSession: { en: 'session unknown', vi: 'chưa rõ phiên' },
  noSessionHint: {
    en: 'The server could not tell which session asked, and no hook event matched this call.',
    vi: 'Server không biết phiên nào gọi và chưa có sự kiện hook nào khớp với lần gọi này.',
  },
  unconfirmed: { en: 'unconfirmed', vi: 'chưa xác nhận' },
} satisfies Record<string, Pair>;

export interface RecallItem {
  id: number;
  createdAt: string;
  path: string;
  rank: number | null;
  score: number | null;
  /** Shown as a link to the session, unless `hideSession`. */
  sessionId?: string | null;
  /** Present when the list is about a session: the memory itself. */
  memoryId?: string;
  text?: string;
  type?: string;
}

/** What the session page reads for its "Memory loaded" list (see readSessionRecalls in features/memory/server/memory.ts). */
export interface SessionRecalls {
  nowMs: number;
  rows: RecallLogRow[];
}

export function RecallList({
  items,
  nowMs,
  title,
  description,
  empty,
  total,
  hideSession = false,
  id,
}: {
  items: RecallItem[];
  nowMs: number;
  title: string;
  description?: string;
  empty: string;
  /** Count shown next to the title when it is larger than the rows listed. */
  total?: number;
  hideSession?: boolean;
  id?: string;
}) {
  const lang = useLocale();
  const path = (value: string): string => (PATHS[value] ? PATHS[value][lang] : value);
  const paths = [...new Set(items.map((item) => item.path))];
  return (
    <Card aria-labelledby={id} data-slot="recall-list">
      <CardHeader className="border-b">
        <CardTitle>
          <h2 id={id} className="flex items-center gap-2 text-[15px] font-semibold">
            {title}
            <Badge variant="secondary" className="tabular-nums">
              {total ?? items.length}
            </Badge>
          </h2>
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
        {paths.length > 1 ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {paths.map((value) => (
              <Badge key={value} variant="outline">
                {path(value)} · {items.filter((item) => item.path === value).length}
              </Badge>
            ))}
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="px-0">
        {items.length === 0 ? (
          <p className="px-4 text-[13px] text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y text-[13px]">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                <Ago iso={item.createdAt} nowMs={nowMs} className="text-muted-foreground" />
                <Badge variant="outline">{path(item.path)}</Badge>
                {item.rank !== null ? (
                  <span className="mono text-xs" title={T.rank[lang]}>
                    #{item.rank}
                  </span>
                ) : null}
                {item.score !== null ? (
                  <span className="mono text-xs text-muted-foreground" title={T.score[lang]}>
                    {item.score.toFixed(2)}
                  </span>
                ) : null}
                {item.text && item.memoryId ? (
                  <span className="flex min-w-0 flex-1 basis-64 items-center gap-2">
                    {item.type ? (
                      <Badge variant="secondary" className="shrink-0">
                        {item.type}
                      </Badge>
                    ) : null}
                    <MemoryLink id={item.memoryId}>
                      <MemoryText>{item.text}</MemoryText>
                    </MemoryLink>
                  </span>
                ) : null}
                {!hideSession && item.sessionId ? (
                  <Link className="mono ml-auto text-xs hover:underline" href={`/sessions/${encodeURIComponent(item.sessionId)}`} title={T.session[lang]}>
                    {item.sessionId.slice(0, 8)}
                  </Link>
                ) : null}
                {!hideSession && !item.sessionId ? (
                  <span className="ml-auto text-xs text-muted-foreground" title={T.noSessionHint[lang]}>
                    {T.noSession[lang]}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
