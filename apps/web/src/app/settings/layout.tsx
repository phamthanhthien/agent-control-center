import { SETTINGS_NAV } from '@/components/layout/nav';
import { Subnav } from '@/components/layout/subnav';

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="-m-6 flex min-h-[calc(100vh-3.25rem)]">
      <Subnav title="set_title" base="/settings" groups={SETTINGS_NAV} />
      <div className="min-w-0 flex-1 px-9 py-6">{children}</div>
    </div>
  );
}
