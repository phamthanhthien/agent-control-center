import { AppLink as Link } from '@/components/common/AppLink';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import type { MemoryDoctor } from '@/services/api/types';
import { useLocale } from '@/hooks/usePrefs';

/* Settings > Memory: the same summary as `acc memory doctor`. */

type Pair = { en: string; vi: string };

const T = {
  title: { en: 'Memory status', vi: 'Tình trạng trí nhớ' },
  hint: { en: 'The same numbers as `acc memory doctor`.', vi: 'Cùng số liệu với `acc memory doctor`.' },
  memories: { en: 'Memories', vi: 'Mục trí nhớ' },
  active: { en: 'active', vi: 'đang dùng' },
  unconfirmed: { en: 'unconfirmed', vi: 'chưa xác nhận' },
  archived: { en: 'archived', vi: 'lưu trữ' },
  queue: { en: 'Waiting', vi: 'Đang chờ' },
  due: { en: 'sessions due for extraction', vi: 'phiên chờ rút trích' },
  review: { en: 'to review', vi: 'chờ duyệt' },
  pairs: { en: 'pairs to compare', vi: 'cặp cần so sánh' },
  promote: { en: 'to promote', vi: 'chờ đưa lên rule/skill' },
  unassigned: { en: 'unassigned sessions', vi: 'phiên chưa gán repo' },
  graph: { en: 'Graph', vi: 'Đồ thị' },
  entities: { en: 'entities', vi: 'thực thể' },
  edges: { en: 'edges', vi: 'cạnh' },
  links: { en: 'memory links', vi: 'liên kết với mục' },
  runs: { en: 'Extraction', vi: 'Rút trích' },
  lastOk: { en: 'last ok', vi: 'lần ok gần nhất' },
  never: { en: 'never', vi: 'chưa có' },
  errors: { en: 'errors in 24 h', vi: 'lỗi trong 24 giờ' },
  logged: { en: 'runs logged', vi: 'lần đã ghi' },
  llm: { en: 'LLM calls today', vi: 'Lần gọi LLM hôm nay' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

function Stat({ label, value, href, warn = false }: { label: string; value: number | string; href?: string; warn?: boolean }) {
  const body = (
    <>
      <span className={`mono text-lg font-semibold tabular-nums ${warn ? 'text-drift' : ''}`}>{value}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </>
  );
  return href ? (
    <Link href={href} className="grid content-start gap-0.5 hover:underline">
      {body}
    </Link>
  ) : (
    <div className="grid content-start gap-0.5">{body}</div>
  );
}

export function MemoryDoctorCard({ doctor }: { doctor: MemoryDoctor }) {
  const lang = useLocale();
  const t = (key: TKey) => T[key][lang] ?? T[key].en;
  const c = doctor.counts;
  const q = doctor.queue;
  return (
    <Card aria-labelledby="h-mem-doctor" data-slot="memory-doctor">
      <CardHeader className="border-b">
        <CardTitle>
          <h2 id="h-mem-doctor" className="text-[15px] font-semibold">
            {t('title')}
          </h2>
        </CardTitle>
        <CardDescription>{t('hint')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <div className="grid content-start gap-3">
          <p className="lbl">{t('memories')}</p>
          <Stat label={t('active')} value={c.active} href="/memory" />
          <Stat label={t('unconfirmed')} value={c.pending} warn={c.pending > 0} />
          <Stat label={t('archived')} value={c.archived} href="/memory?tab=archive" />
        </div>
        <div className="grid content-start gap-3">
          <p className="lbl">{t('queue')}</p>
          <Stat label={t('due')} value={q.due} />
          <Stat label={t('review')} value={q.review + q.pairs} href="/memory?tab=review" warn={q.review + q.pairs > 0} />
          <Stat label={t('promote')} value={q.promotions} href="/memory?tab=review" />
          <Stat label={t('unassigned')} value={q.unassignedSessions} warn={q.unassignedSessions > 0} />
        </div>
        <div className="grid content-start gap-3">
          <p className="lbl">{t('graph')}</p>
          <Stat label={t('entities')} value={doctor.graph.entities} href="/memory?tab=graph" />
          <Stat label={t('edges')} value={doctor.graph.edges} />
          <Stat label={t('links')} value={doctor.graph.links} />
        </div>
        <div className="grid content-start gap-3">
          <p className="lbl">{t('runs')}</p>
          <Stat label={t('logged')} value={doctor.runs.total} />
          <Stat label={t('errors')} value={doctor.runs.errors24h} warn={doctor.runs.errors24h > 0} />
          <p className="text-xs text-muted-foreground">
            {t('lastOk')}: <span className="mono">{doctor.runs.lastOkAt ? doctor.runs.lastOkAt.slice(0, 16).replace('T', ' ') : t('never')}</span>
          </p>
          <p className="flex flex-wrap gap-1.5" aria-label={t('llm')}>
            {doctor.llm.map((item) => (
              <Badge key={item.provider} variant="secondary" className="mono tabular-nums">
                {item.provider} {item.used}/{item.limit}
              </Badge>
            ))}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
