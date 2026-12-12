import { DetailFallback } from '@/components/common/PageFallback';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/PageTabs';
import { useMcpQuery } from '@/services/queries/library/useMcpQuery';
import { LibraryGate } from '../components/LibraryGate';
import { McpView } from '../components/McpView';

/** Library > MCP and Library > Hooks: the same read and view, two pages (apps/web app/library/mcp and hooks). */
export function McpPage({ section }: { section: 'mcp' | 'hooks' }) {
  const query = useMcpQuery();
  return (
    <LibraryGate query={query} fallback={<DetailFallback />}>
      <PageTabs tabs={TABS.mcp} className="mx-auto max-w-[1440px]" />
      {query.data ? <McpView section={section} data={query.data} /> : null}
    </LibraryGate>
  );
}
