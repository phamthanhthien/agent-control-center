'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense } from 'react';
import { Icon } from '@/components/acc/icon';
import { useT } from '@/components/acc/i18n';
import type { SubGroup } from '@/components/acc/nav';
import type { V4Key } from '@/lib/dict/v4';

/** Secondary navigation column of Library and Settings (v4 `subnav`). `counts` is keyed by item slug. */
type Props = {
  title: V4Key;
  base: '/library' | '/settings';
  groups: SubGroup[];
  counts?: Record<string, string | number | null>;
};

export function Subnav(props: Props) {
  return (
    <Suspense fallback={<SubnavBody {...props} rest="" />}>
      <SubnavRoute {...props} />
    </Suspense>
  );
}

function SubnavRoute(props: Props) {
  const pathname = usePathname();
  return <SubnavBody {...props} rest={pathname.startsWith(`${props.base}/`) ? pathname.slice(props.base.length + 1) : ''} />;
}

function SubnavBody({ title, groups, counts = {}, rest }: Props & { rest: string }) {
  const t = useT();
  const active = (slug: string) => rest === slug || rest.startsWith(`${slug}/`);
  return (
    <nav className="w-56 flex-none border-r px-3 py-6" aria-label={t(title)}>
      <h2 className="px-2.5 pb-4 text-[17px] font-semibold">{t(title)}</h2>
      {groups.map((group) => (
        <div key={group.key ?? 'top'} className="pb-4">
          {group.key ? <p className="lbl px-2.5 pb-1.5">{t(group.key)}</p> : null}
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const count = counts[item.slug];
              return (
                <Link key={item.slug} className="subi" href={item.href} aria-current={active(item.slug) ? 'page' : undefined}>
                  <Icon n={item.icon} className="opacity-70" />
                  <span className="flex-1">{t(item.key)}</span>
                  {count != null ? <span className="text-xs text-muted-foreground">{count}</span> : null}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
