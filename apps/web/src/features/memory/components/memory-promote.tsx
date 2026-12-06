'use client';

import Link from 'next/link';
import { Button } from '@acc/ui/components/button';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import type { PromotionSuggestion } from '@acc/db';
import { Icon } from '@/components/common/icon';
import { Ago } from '@/components/common/repo-common';
import { dismissPromotionAction, promoteMemoryAction } from '@/features/memory/server/actions';
import type { PromotedView } from '@/features/memory/server/memory';
import { useLocale } from '@/lib/prefs';
import { ScopeCell, TypeTag, type Runner } from './memory-parts';
import { MemoryText } from '@/components/common/memory-text';

/* To review > Promote (docs/spec-memory.md §8.6): memories seen in 3 or more sessions that read like a rule or a skill. Accepting writes a
 * switched-off draft in the registry and links it to the memory; nothing is turned on. */

type Pair = { en: string; vi: string };

const T = {
  title: { en: 'Could be a rule or a skill', vi: 'Có thể thành rule hoặc skill' },
  hint: {
    en: 'Seen in three or more sessions. A rule is always-on guidance; a skill is a procedure an agent loads when it needs it. Accepting writes a draft that is switched off. The memory stays active until you turn the draft on, then it is archived so it is not loaded twice.',
    vi: 'Gặp ở từ ba phiên trở lên. Rule là chỉ dẫn luôn áp dụng; skill là quy trình agent nạp khi cần. Chấp nhận sẽ ghi một bản nháp đang tắt. Mục này vẫn hoạt động cho tới khi anh bật bản nháp, lúc đó mục được lưu trữ để không nạp hai lần.',
  },
  sessions: { en: 'sessions', vi: 'phiên' },
  asRule: { en: 'Promote to rule', vi: 'Đưa lên rule' },
  asSkill: { en: 'Promote to skill', vi: 'Đưa lên skill' },
  suggested: { en: 'suggested', vi: 'gợi ý' },
  dismiss: { en: 'Not now', vi: 'Để sau' },
  confirm: {
    en: 'Write a {kind} draft from this memory? It starts switched off and the memory stays active.',
    vi: 'Ghi bản nháp {kind} từ mục này? Bản nháp bắt đầu ở trạng thái tắt và mục vẫn hoạt động.',
  },
  promoted: { en: 'Promoted drafts', vi: 'Bản nháp đã đưa lên' },
  promotedHint: { en: 'Switched off until you turn them on in the Library.', vi: 'Đang tắt cho tới khi anh bật trong Thư viện.' },
  rule: { en: 'rule', vi: 'rule' },
  skill: { en: 'skill', vi: 'skill' },
  open: { en: 'Open memory', vi: 'Mở mục' },
} satisfies Record<string, Pair>;

type TKey = keyof typeof T;

function useT() {
  const lang = useLocale();
  return (key: TKey) => T[key][lang] ?? T[key].en;
}

export function PromotionSection({ items, nowMs, runner }: { items: PromotionSuggestion[]; nowMs: number; runner: Runner }) {
  const t = useT();
  if (items.length === 0) return null;
  const promote = (item: PromotionSuggestion, kind: 'rule' | 'skill') => () => {
    if (!window.confirm(t('confirm').replace('{kind}', t(kind)))) return;
    runner.run(() => promoteMemoryAction(item.memory.id, kind));
  };
  return (
    <section className="space-y-2" aria-labelledby="review-promote">
      <div>
        <h2 id="review-promote" className="text-[15px] font-semibold">
          {t('title')} <Tag>{items.length}</Tag>
        </h2>
        <p className="max-w-3xl text-xs text-muted-foreground">{t('hint')}</p>
      </div>
      <Card size="flat" render={<ul />} className="divide-y">
        {items.map((item) => (
          <li key={item.memory.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
            <TypeTag type={item.memory.type} />
            <span className="min-w-0 flex-1 text-[13px] leading-snug">
              <Link className="hover:underline" href={`/memory/${encodeURIComponent(item.memory.id)}`}>
                <MemoryText>{item.memory.text}</MemoryText>
              </Link>
              <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <ScopeCell memory={item.memory} />
                <span className="mono">
                  {item.sessions} {t('sessions')}
                </span>
                <Ago iso={item.memory.updatedAt} nowMs={nowMs} />
              </span>
            </span>
            <span className="inline-flex flex-wrap items-center gap-1">
              <Button
                type="button"
                variant={item.suggested === 'rule' ? 'default' : 'secondary'}
                size="compact"
                disabled={runner.pending}
                aria-label={item.suggested === 'rule' ? `${t('asRule')} (${t('suggested')})` : t('asRule')}
                onClick={promote(item, 'rule')}
              >
                <Icon n="shield" />
                {t('asRule')}
              </Button>
              <Button
                type="button"
                variant={item.suggested === 'skill' ? 'default' : 'secondary'}
                size="compact"
                disabled={runner.pending}
                aria-label={item.suggested === 'skill' ? `${t('asSkill')} (${t('suggested')})` : t('asSkill')}
                onClick={promote(item, 'skill')}
              >
                <Icon n="wand" />
                {t('asSkill')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="compact"
                disabled={runner.pending}
                onClick={() => runner.run(() => dismissPromotionAction(item.memory.id))}
              >
                {t('dismiss')}
              </Button>
            </span>
          </li>
        ))}
      </Card>
    </section>
  );
}

export function PromotedSection({ items, nowMs }: { items: PromotedView[]; nowMs: number }) {
  const t = useT();
  const done = items.filter((item) => item.status === 'promoted');
  if (done.length === 0) return null;
  return (
    <section className="space-y-2" aria-labelledby="review-promoted">
      <div>
        <h2 id="review-promoted" className="text-[15px] font-semibold">
          {t('promoted')} <Tag>{done.length}</Tag>
        </h2>
        <p className="text-xs text-muted-foreground">{t('promotedHint')}</p>
      </div>
      <Card size="flat" render={<ul />} className="divide-y">
        {done.map((item) => (
          <li key={item.memoryId} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <Tag>{item.kind ? t(item.kind) : '—'}</Tag>
            <span className="mono text-xs">{item.artifactPath}</span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
              <MemoryText>{item.text}</MemoryText>
            </span>
            <span className="text-xs text-muted-foreground">
              <Ago iso={item.createdAt} nowMs={nowMs} />
            </span>
            <Button render={<Link href={`/memory/${encodeURIComponent(item.memoryId)}`} />} nativeButton={false} variant="ghost" size="compact">
              {t('open')}
            </Button>
          </li>
        ))}
      </Card>
    </section>
  );
}
