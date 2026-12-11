import type { ReactNode } from 'react';
import { useRouterState } from '@tanstack/react-router';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { AppLink } from './AppLink';
import { Icon, type IconName } from './Icon';

export interface SubnavItem {
  href: string;
  key: MessageKey;
  icon: IconName;
}
export interface SubnavGroup {
  key: MessageKey | null;
  items: SubnavItem[];
}

/** A page with a second-level menu on the left (apps/web `Subnav`): Settings. The active item is the one whose path is the current one. */
export function Subnav({ title, groups, children }: { title: MessageKey; groups: SubnavGroup[]; children: ReactNode }) {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return (
    <div className="-m-6 flex min-h-full">
      <nav aria-label={t(title)} className="w-56 shrink-0 border-r px-3 py-6">
        <h2 className="px-2 pb-2 text-[13px] font-semibold">{t(title)}</h2>
        {groups.map((group, index) => (
          <div key={group.key ?? index} className={index > 0 ? 'mt-4' : ''}>
            {group.key ? <p className="lbl px-2 pb-1">{t(group.key)}</p> : null}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = pathname === item.href;
                return (
                  <li key={item.href}>
                    <AppLink
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-muted-foreground hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        active && 'bg-accent font-medium text-foreground'
                      )}
                    >
                      <Icon n={item.icon} />
                      {t(item.key)}
                    </AppLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="min-w-0 flex-1 px-9 py-6">{children}</div>
    </div>
  );
}
