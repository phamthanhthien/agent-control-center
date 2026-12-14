import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/PageTabs';

/** The Paths & database | About tab row shared by both pages (apps/web renders it above SettingsView). */
export function SystemTabs() {
  return <PageTabs tabs={TABS.system} className="max-w-4xl" />;
}
