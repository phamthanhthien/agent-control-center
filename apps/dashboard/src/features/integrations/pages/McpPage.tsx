import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { useMcpQuery } from '@/services/queries/integrations/useMcpQuery';
import { HooksCards } from '../components/HooksCards';
import { McpServersCard } from '../components/McpServersCard';

/** Library > MCP servers and Library > Hooks: the same read, two pages (apps/web `McpView`). */
export function McpPage({ section }: { section: 'mcp' | 'hooks' }) {
  const { t } = useI18n();
  const query = useMcpQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={5} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { lint } = query.data;
  return (
    <div data-page="mcp" className="mx-auto max-w-[1440px] space-y-4">
      <PageHeader
        size="md"
        title={section === 'hooks' ? t('d.mcp.hooks') : t('d.mcp.servers')}
        sub={
          <>
            {t('d.mcp.sub')} <span className="mono">registry/mcp/servers.yaml</span>, <span className="mono">registry/hooks/</span>
          </>
        }
        actions={
          <>
            <span className="mono hidden text-xs text-muted-foreground lg:inline">acc mcp sync</span>
            <Button variant="secondary" type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>
              <Icon n="refresh" className={query.isFetching ? 'animate-spin' : ''} />
              {t('d.sk.recheck')}
            </Button>
          </>
        }
      />
      {section === 'mcp' && lint.length > 0 ? (
        <div className="flex items-start gap-3 rounded-lg border border-error/30 bg-error/10 px-4 py-3 text-error" role="alert">
          <Icon n="x" className="mt-0.5 size-5" />
          <div className="flex-1 text-[13px]">
            <p>
              <b>{t('d.mcp.lint', { n: lint.length })}</b>
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              {lint.map((issue) => (
                <li key={`${issue.file}:${issue.message}`}>
                  <span className="mono">{issue.file}</span>: {issue.message}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {section === 'mcp' ? <McpServersCard data={query.data} /> : <HooksCards data={query.data} />}
    </div>
  );
}
