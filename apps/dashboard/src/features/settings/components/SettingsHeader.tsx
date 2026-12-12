import type { ReactNode } from 'react';
import { SectionMotion } from '@/components/common/SectionMotion';

/** Title and sub line of a Settings page. It fades in first; the page's own sections follow from `index={1}`. */
export function SettingsHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <SectionMotion index={0} className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {sub ? <p className="mt-1 text-[13px] text-muted-foreground">{sub}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </SectionMotion>
  );
}
