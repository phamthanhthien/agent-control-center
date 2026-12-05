import { Suspense } from 'react';
import { SETTINGS_NAV } from '@/components/layout/nav';
import { Subnav } from '@/components/layout/subnav';
import { SubnavLoader } from '@/components/layout/subnav-loader';

const CONTENT = 'min-w-0 flex-1 px-9 py-6';

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <Subnav title="set_title" base="/settings" groups={SETTINGS_NAV} contentClassName={CONTENT}>
          {children}
        </Subnav>
      }
    >
      <SubnavLoader title="set_title" base="/settings" groups={SETTINGS_NAV} contentClassName={CONTENT}>
        {children}
      </SubnavLoader>
    </Suspense>
  );
}
