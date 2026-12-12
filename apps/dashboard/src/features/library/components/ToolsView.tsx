import { AppLink as Link } from '@/components/common/AppLink';
import { Badge } from '@/components/ui/badge';
import { Tag } from '@/components/ui/tag';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/common/Icon';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { TOOLS_PAGE_DICT, type ToolsPageKey } from '@/features/library/dict';
import type { ToolRow, ToolsData } from '@/services/api/types';
import { pick } from '@/hooks/useT';
import { useLocale } from '@/hooks/usePrefs';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-[13px]">{children}</dd>
    </div>
  );
}

function ToolCard({ tool, t }: { tool: ToolRow; t: (key: ToolsPageKey) => string }) {
  const on = tool.workspaces.filter((item) => item.on);
  const off = tool.workspaces.filter((item) => !item.on);
  return (
    <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby={`h-tool-${tool.id}`}>
      <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 id={`h-tool-${tool.id}`} className="text-[15px] font-semibold">
            {tool.name} <span className="mono text-xs font-normal text-muted-foreground">{tool.id}</span>
          </h2>
          <p className="text-xs text-muted-foreground">{tool.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {tool.kinds.map((kind) => (
            <Tag key={kind}>{kind}</Tag>
          ))}
        </div>
      </div>
      <dl className="grid gap-x-6 gap-y-3 px-4 py-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label={t('tp.pinned')}>
          <span className="mono">{tool.version}</span>
        </Field>
        <Field label={t('tp.installed')}>
          {tool.installed ? <span className="mono">{tool.installed}</span> : <span className="text-muted-foreground">{t('tp.not_installed')}</span>}
        </Field>
        <Field label={t('tp.default')}>
          <Badge variant={tool.defaultOn ? 'deviceOn' : 'deviceOff'} size="sm">
            {tool.defaultOn ? t('tp.on') : t('tp.off')}
          </Badge>
        </Field>
        <Field label={t('tp.install')}>
          <span className="mono">{tool.install.method}</span>
          {tool.install.package ? (
            <>
              {' '}
              <span className="text-xs text-muted-foreground">
                {t('tp.package')}: <span className="mono">{tool.install.package}</span>
              </span>
            </>
          ) : null}
        </Field>
        {tool.mcp ? (
          <div className="sm:col-span-2 xl:col-span-4">
            <Field label={`${t('tp.mcp')} (${tool.mcp.transport})`}>
              <span className="mono text-xs break-all">{tool.mcp.target}</span>
              <span className="ml-2 text-xs text-muted-foreground">{tool.mcp.gateway ? t('tp.gateway') : t('tp.direct')}</span>
            </Field>
          </div>
        ) : null}
        <div className="sm:col-span-2 xl:col-span-4">
          <Field label={t('tp.workspaces')}>
            {tool.workspaces.length === 0 ? (
              <span className="text-muted-foreground">{t('tp.no_workspaces')}</span>
            ) : (
              <div className="space-y-1">
                <p>
                  <span className="text-muted-foreground">{t('tp.enabled_in')}: </span>
                  {on.length === 0 ? <span className="text-muted-foreground">{t('tp.none')}</span> : null}
                  {on.map((item) => (
                    <Link key={item.id} href={`/workspaces/${encodeURIComponent(item.id)}`} className="mr-1.5 inline-block">
                      <Badge variant="deviceOn" size="sm">
                        {item.id}
                      </Badge>
                    </Link>
                  ))}
                </p>
                {off.length > 0 ? (
                  <p>
                    <span className="text-muted-foreground">{t('tp.off_in')}: </span>
                    {off.map((item) => (
                      <Link key={item.id} href={`/workspaces/${encodeURIComponent(item.id)}`} className="mr-1.5 inline-block">
                        <Badge variant="deviceOff" size="sm">
                          {item.id}
                        </Badge>
                      </Link>
                    ))}
                  </p>
                ) : null}
              </div>
            )}
          </Field>
        </div>
      </dl>
    </Card>
  );
}

export function ToolsView({ data }: { data: ToolsData }) {
  const lang = useLocale();
  const t = (key: ToolsPageKey) => pick(TOOLS_PAGE_DICT[key], lang);
  return (
    <div data-page="tools" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0} className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('tp.title')}</h1>
          <p className="text-[13px] text-muted-foreground">
            {t('tp.sub')} <span className="mono">registry/tools/</span>
          </p>
        </div>
        <Link href="/workspaces" className="text-[13px] text-primary hover:underline">
          {t('tp.manage')}
        </Link>
      </SectionMotion>

      {data.error ? (
        <SectionMotion
          index={1}
          className="flex items-start gap-3 rounded-lg border border-error/30 bg-error/10 px-4 py-3 text-error"
          style={{ borderColor: 'color-mix(in oklab,var(--c) 35%,transparent)', background: 'color-mix(in oklab,var(--c) 10%,transparent)' }}
          role="alert"
        >
          <Icon n="x" className="mt-0.5 size-5" />
          <div className="flex-1 text-[13px]">
            <p>
              <b>{t('tp.error')}</b>
            </p>
            <p className="mono mt-1 break-words text-muted-foreground">{data.error}</p>
          </div>
        </SectionMotion>
      ) : null}

      {data.tools.length > 0 ? (
        // Tool cards come in one after another; the list is short (one card per pinned tool).
        <Stagger className="space-y-4">
          {data.tools.map((tool) => (
            <StaggerItem key={tool.id}>
              <ToolCard tool={tool} t={t} />
            </StaggerItem>
          ))}
        </Stagger>
      ) : null}
      {!data.error && data.tools.length === 0 ? <p className="text-[13px] text-muted-foreground">{t('tp.empty')}</p> : null}
    </div>
  );
}
