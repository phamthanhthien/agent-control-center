import { useEffect, useState } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { MorphIcon } from '@/components/common/MorphIcon';
import { SectionMotion } from '@/components/common/SectionMotion';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { useMcpQuery } from '@/services/queries/integrations/useMcpQuery';
import { HooksCards } from '../components/HooksCards';
import { McpServersCard } from '../components/McpServersCard';

/** How long the Recheck button shows a tick after a recheck ends. */
const DONE_MS = 1500;

/** A flag that turns itself off `DONE_MS` after it is set. */
function useFlash(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => setOn(false), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [on]);
  return [on, () => setOn(true)];
}

/** Library > MCP servers and Library > Hooks: the same read, two pages (apps/web `McpView`). */
export function McpPage({ section }: { section: 'mcp' | 'hooks' }) {
  const { t } = useI18n();
  const query = useMcpQuery();
  // Only a recheck the user asked for ends in a tick; background refetches keep the plain icon.
  const [checked, flash] = useFlash();
  if (query.isPending) return <PageSkeleton cards={0} rows={5} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { lint } = query.data;
  return (
    <div data-page="mcp" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0}>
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
              <Button
                variant="secondary"
                type="button"
                disabled={query.isFetching}
                onClick={() => void query.refetch().then((result) => (result.isError ? undefined : flash()))}
              >
                <MorphIcon n={checked ? 'check' : 'refresh'} className={query.isFetching ? 'animate-spin' : ''} />
                {t('d.sk.recheck')}
              </Button>
            </>
          }
        />
      </SectionMotion>
      {section === 'mcp' && lint.length > 0 ? (
        <SectionMotion index={1} className="flex items-start gap-3 rounded-lg border border-error/30 bg-error/10 px-4 py-3 text-error" role="alert">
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
        </SectionMotion>
      ) : null}
      {/* Keyed by section so moving between MCP servers and Hooks fades the new card in. */}
      <SectionMotion key={section} index={2}>
        {section === 'mcp' ? <McpServersCard data={query.data} /> : <HooksCards data={query.data} />}
      </SectionMotion>
    </div>
  );
}
