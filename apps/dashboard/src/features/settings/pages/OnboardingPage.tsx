import type { OnboardingReport, OnboardingToolRow } from '@acc/server-client/browser';
import { useState } from 'react';
import { AppLink as Link } from '@/components/common/AppLink';
import { ErrorState } from '@/components/common/ErrorState';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { MorphStateIcon } from '@/components/common/MorphStateIcon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R, useRedact } from '@/components/common/Redact';
import { SoonButton } from '@/components/common/SoonButton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/DataTable';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tag } from '@/components/ui/tag';
import type { MessageKey } from '@/configs/i18n';
import { useAppRouter } from '@/hooks/useAppRouter';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { useOnboardingInitMutation } from '@/services/mutations/setup/useOnboardingInitMutation';
import { useOnboardingQuery } from '@/services/queries/setup/useOnboardingQuery';
import { baseName, cliEquivalent, STEP_KEYS, TARGETS } from '../lib/onboarding';

function Found({ ok, className }: { ok: boolean; className?: string }) {
  const { t } = useI18n();
  return ok ? (
    <StatusBadge kind="synced" className={className}>
      <Icon n="check" />
      {t('v.ob_found')}
    </StatusBadge>
  ) : (
    <StatusBadge kind="disabled" className={className}>
      <Icon n="minus" />
      {t('v.ob_not_found')}
    </StatusBadge>
  );
}

function ToolLine({ tool }: { tool: OnboardingToolRow }) {
  return (
    <TableRow>
      <TableCell>
        <b className="font-medium">{tool.name}</b>
      </TableCell>
      <TableCell>
        <Found ok={tool.found} />
      </TableCell>
      <TableCell className="mono text-xs">{tool.version}</TableCell>
      <TableCell className="mono text-xs text-muted-foreground">{tool.location}</TableCell>
      <TableCell className="text-xs text-muted-foreground">{tool.note}</TableCell>
    </TableRow>
  );
}

/** Settings > Onboarding (apps/web app/settings/onboarding): GET /api/v1/onboarding, then POST /api/v1/onboarding/init. */
export function OnboardingPage() {
  const query = useOnboardingQuery();
  if (query.isPending) return <PageSkeleton cards={2} rows={4} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <Wizard data={query.data} />;
}

function Wizard({ data }: { data: OnboardingReport }) {
  const { t, rich } = useI18n();
  const redactText = useRedact();
  const router = useAppRouter();
  const init = useOnboardingInitMutation();
  const [s, setS] = useState(0);
  const [regPath, setRegPath] = useState(data.registry.path);
  const [regMode, setRegMode] = useState<'existing' | 'template'>('existing');
  const [wsPath, setWsPath] = useState(data.workspace.path);
  const [profile, setProfile] = useState(data.defaults.profile);
  const [delivery, setDelivery] = useState(data.defaults.delivery);
  const [content, setContent] = useState(data.defaults.content);
  const [targets, setTargets] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(TARGETS.map((target) => [target.id, data.targets[target.id] ?? false]))
  );
  const [dry, setDry] = useState(true);
  const [copied, setCopied] = useState(false);

  const found = new Map(data.tools.map((tool) => [tool.key, tool.found]));
  const ws = baseName(wsPath);
  const chosen = TARGETS.filter((target) => targets[target.id]);
  const cli = cliEquivalent({
    step: s,
    regPath,
    wsPath,
    dry,
    targetIds: chosen.map((target) => target.id),
    toolsFound: data.tools.filter((tool) => tool.found).map((tool) => tool.key),
  });
  const cliShown = redactText(cli);
  const mono = (text: string) => <span className="mono">{text}</span>;
  const lastStep = STEP_KEYS.length - 1;

  const panels = [
    /* 0 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">{t('v.ob_m_h')}</h2>
        <p className="text-xs text-muted-foreground">{t('v.ob_m_sub')}</p>
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-[auto_1fr]">
        <span className="grid size-12 place-items-center rounded-lg border bg-muted">
          <Icon n="laptop" className="size-6" />
        </span>
        <div>
          <div className="flex items-center gap-2">
            <b className="mono text-[15px]">{data.machine ? <R kind="machine">{data.machine.hostname}</R> : '\u2014'}</b>
            {data.machine ? (
              <StatusBadge kind="synced">
                <Icon n="check" />
                {t('v.ob_m_detected')}
              </StatusBadge>
            ) : (
              <StatusBadge kind="disabled">
                <Icon n="minus" />
                {t('v.ob_m_none')}
              </StatusBadge>
            )}
          </div>
          <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-muted-foreground">{t('v.ob_m_os')}</dt>
            <dd>{data.machine?.os ?? '\u2014'}</dd>
            <dt className="text-muted-foreground">{t('v.ob_m_id')}</dt>
            <dd className="mono">{data.machine ? <R kind="machine">{data.machine.machineId}</R> : '\u2014'}</dd>
            <dt className="text-muted-foreground">{t('v.ob_m_home')}</dt>
            <dd className="mono">{data.machine?.home ?? '\u2014'}</dd>
            <dt className="text-muted-foreground">{t('v.ob_m_node')}</dt>
            <dd className="mono">{data.machine?.node ?? '\u2014'}</dd>
          </dl>
        </div>
      </div>
      <p className="border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
        {rich('v.ob_m_foot', {
          link: (
            <Link href="/settings/machines" className="text-primary hover:underline">
              {t('v.set_machines')}
            </Link>
          ),
          db: mono('~/.acc/acc.db'),
        })}
      </p>
    </>,
    /* 1 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">{t('v.ob_t_h')}</h2>
        <p className="text-xs text-muted-foreground">{t('v.ob_t_sub')}</p>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('v.ob_t_tool')}</TableHead>
            <TableHead>{t('v.ob_t_status')}</TableHead>
            <TableHead>{t('v.ob_t_version')}</TableHead>
            <TableHead>{t('v.ob_t_location')}</TableHead>
            <TableHead>{t('v.ob_t_note')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.tools.map((tool) => (
            <ToolLine key={tool.key} tool={tool} />
          ))}
        </TableBody>
      </Table>
    </>,
    /* 2 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">{t('v.ob_r_h')}</h2>
        <p className="text-xs text-muted-foreground">{t('v.ob_r_sub')}</p>
      </div>
      <div className="space-y-3 p-4">
        <RadioGroup
          value={regMode}
          onValueChange={(v) => setRegMode(v as 'existing' | 'template')}
          className="grid gap-2 md:grid-cols-2"
          aria-label={t('v.ob_r_aria')}
        >
          <Label className="opt">
            <RadioGroupItem value="existing" className="mt-0.5" />
            <span>
              <b>{t('v.ob_r_existing')}</b>
              <span className="block text-xs text-muted-foreground">{rich('v.ob_r_existing_s', { code: mono('rules/') })}</span>
            </span>
          </Label>
          <Label className="opt">
            <RadioGroupItem value="template" className="mt-0.5" />
            <span>
              <b>{t('v.ob_r_template')}</b>
              <span className="block text-xs text-muted-foreground">{rich('v.ob_r_template_s', { code: mono('git init') })}</span>
            </span>
          </Label>
        </RadioGroup>
        <Label className="block text-xs font-medium">
          {t('v.ob_r_path')}
          <div className="mt-1 flex gap-2">
            <Input className="mono flex-1" value={regPath} onChange={(e) => setRegPath(e.target.value)} aria-describedby="reg-ok" />
            <SoonButton hint={t('v.ob_browse_hint')}>{t('v.ob_browse')}</SoonButton>
          </div>
        </Label>
        <p id="reg-ok" className="flex items-center gap-2 text-xs">
          {data.registry.valid ? (
            <>
              <StatusBadge kind="synced">
                <Icon n="check" />
                {t('v.ob_r_valid')}
              </StatusBadge>
              <span className="text-muted-foreground">
                {data.registry.counts} · <span className="mono">rules@{data.registry.version}</span>
              </span>
            </>
          ) : (
            <StatusBadge kind="error">
              <Icon n="x" />
              {t('v.ob_not_found')}
            </StatusBadge>
          )}
        </p>
      </div>
    </>,
    /* 3 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">{t('v.ob_w_h')}</h2>
        <p className="text-xs text-muted-foreground">
          {rich('v.ob_w_sub', {
            link: (
              <Link href="/workspaces#add" className="text-primary hover:underline">
                {t('v.ob_w_add')}
              </Link>
            ),
          })}
        </p>
      </div>
      <div className="space-y-3 p-4">
        <Label className="block text-xs font-medium">
          {t('v.ob_w_path')}
          <div className="mt-1 flex gap-2">
            <Input className="mono flex-1" value={wsPath} onChange={(e) => setWsPath(e.target.value)} placeholder="~/work/my-repo" />
            <SoonButton hint={t('v.ob_browse_hint')}>{t('v.ob_browse')}</SoonButton>
          </div>
        </Label>
        <div className="rounded-md border p-3 text-[13px]">
          <p className="lbl mb-2">{t('v.ob_w_detected')}</p>
          <div className="flex flex-wrap gap-1.5">
            {data.workspace.stack.length ? (
              data.workspace.stack.map((tag) => <Tag key={tag}>{tag}</Tag>)
            ) : (
              <span className="text-xs text-muted-foreground">{t('v.ob_w_nothing')}</span>
            )}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{data.workspace.summary ? <R>{data.workspace.summary}</R> : t('v.ob_w_no_git')}</p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {data.profiles.length > 0 ? (
            <Label className="block text-xs font-medium">
              {t('v.ob_w_profile')}
              <FormSelect
                value={profile}
                triggerClassName="mt-1 w-full"
                onValueChange={setProfile}
                options={data.profiles.map((p) => ({ value: p, label: p }))}
              />
            </Label>
          ) : null}
          <Label className="block text-xs font-medium">
            {t('v.ob_w_delivery')}
            <FormSelect
              value={delivery}
              triggerClassName="mt-1 w-full"
              onValueChange={setDelivery}
              options={[
                { value: 'local', label: 'local' },
                { value: 'commit', label: 'commit' },
              ]}
            />
          </Label>
          <Label className="block text-xs font-medium">
            {t('v.ob_w_content')}
            <FormSelect
              value={content}
              triggerClassName="mt-1 w-full"
              onValueChange={setContent}
              options={[
                { value: 'hybrid', label: 'hybrid' },
                { value: 'files', label: 'files' },
                ...(content === 'mcp-only' ? [{ value: 'mcp-only', label: 'mcp-only' }] : []),
              ]}
            />
          </Label>
        </div>
      </div>
    </>,
    /* 4 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">{t('v.ob_g_h')}</h2>
        <p className="text-xs text-muted-foreground">
          {rich('v.ob_g_sub', {
            link: (
              <Link href="/settings/ai-tools" className="text-primary hover:underline">
                {t('v.ob_g_link')}
              </Link>
            ),
          })}
        </p>
      </div>
      <div className="grid gap-2 p-4 md:grid-cols-2">
        {TARGETS.map((target) => (
          <Label key={target.id} className="opt">
            <Checkbox
              checked={targets[target.id] ?? false}
              onCheckedChange={(next) => setTargets({ ...targets, [target.id]: next === true })}
              className="mt-0.5"
            />
            <span className="flex-1">
              <b>{target.label}</b>
              {target.tool ? (
                <>
                  {' '}
                  <Found ok={found.get(target.tool) ?? false} className="ml-1" />
                </>
              ) : null}
              <span className={`${target.pathMono ? 'mono' : ''} block text-xs text-muted-foreground`}>
                {target.pathMono ? target.path : t(target.path as MessageKey)}
              </span>
            </span>
          </Label>
        ))}
      </div>
    </>,
    /* 5 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">{t('v.ob_f_h')}</h2>
        <p className="text-xs text-muted-foreground">{t('v.ob_f_sub')}</p>
      </div>
      <dl className="grid grid-cols-[9rem_1fr] gap-y-2 p-4 text-[13px]">
        <dt className="text-muted-foreground">{t('v.ob_f_machine')}</dt>
        <dd className="mono">{data.machine ? <R>{`${data.machine.hostname} \u00b7 ${data.machine.machineId}`}</R> : '\u2014'}</dd>
        <dt className="text-muted-foreground">{t('v.ob_f_db')}</dt>
        <dd className="mono">{data.dbExists ? t('v.ob_f_db_exists') : t('v.ob_f_db_new')}</dd>
        <dt className="text-muted-foreground">{t('v.ob_f_registry')}</dt>
        <dd className="mono">{regPath || '\u2014'}</dd>
        <dt className="text-muted-foreground">{t('v.ob_f_workspace')}</dt>
        <dd className="mono">{ws ? <R>{[ws, profile, delivery, content].filter(Boolean).join(' \u00b7 ')}</R> : '\u2014'}</dd>
        <dt className="text-muted-foreground">{t('v.ob_f_targets')}</dt>
        <dd>{chosen.map((target) => target.label).join(', ') || '\u2014'}</dd>
      </dl>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-3">
        <Label className="flex items-center gap-2 text-[13px]">
          <Checkbox checked={dry} onCheckedChange={(next) => setDry(next === true)} />
          {t('v.ob_f_dry')}
        </Label>
        <span className="ml-auto"></span>
        {init.isError ? (
          <span role="status" className="text-xs text-error">
            {init.error.message}
          </span>
        ) : null}
        <Button type="button" variant="default" disabled={init.isPending} onClick={() => init.mutate(undefined, { onSuccess: () => router.push('/') })}>
          <Icon n="rocket" />
          {t('v.ob_f_go')}
        </Button>
      </div>
    </>,
  ];

  return (
    <div data-page="onboarding" className="mx-auto max-w-[1100px] space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{t('v.ob_title')}</h1>
        <p className="text-[13px] text-muted-foreground">{rich('v.ob_sub', { cmd: mono('acc init') })}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <Card size="flat" render={<nav />} className="h-fit space-y-0.5 p-2" aria-label={t('v.ob_steps')} id="steps">
          {STEP_KEYS.map((key, i) => (
            <Button
              key={key}
              type="button"
              variant="ghost"
              className="group/step h-auto w-full justify-start gap-2.5 px-2.5 py-1.5 text-left text-[13px] font-normal aria-[current=step]:bg-accent aria-[current=step]:font-medium aria-[current=step]:text-foreground"
              aria-current={i === s ? 'step' : undefined}
              data-s={i}
              onClick={() => setS(i)}
            >
              <span
                className={cn(
                  'no grid size-[22px] flex-none place-items-center rounded-full border text-[11px] font-semibold text-muted-foreground tabular-nums group-aria-[current=step]/step:border-transparent group-aria-[current=step]/step:bg-primary group-aria-[current=step]/step:text-primary-foreground',
                  i < s && 'border-synced/40 bg-synced/15 text-synced'
                )}
              >
                {i < s ? <Icon n="tick" className="size-3" /> : i + 1}
              </span>
              {t(key)}
            </Button>
          ))}
        </Card>

        <div className="space-y-4">
          <Card size="flat" render={<section />} id="panel" aria-live="polite">
            {panels[s]}
          </Card>

          <div className="flex items-center justify-between">
            <Button type="button" variant="secondary" id="back" disabled={s === 0} onClick={() => setS((v) => Math.max(0, v - 1))}>
              <Icon n="chev" className="rotate-180" />
              {t('v.ob_back')}
            </Button>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground" id="count">
                {t('v.ob_count', { n: s + 1, total: STEP_KEYS.length })}
              </span>
              {s === lastStep ? null : (
                <Button type="button" variant="default" id="next" onClick={() => setS((v) => Math.min(lastStep, v + 1))}>
                  {t('v.ob_next')}
                  <Icon n="chev" />
                </Button>
              )}
            </div>
          </div>

          <Card size="flat" render={<section />} aria-labelledby="h-cli">
            <div className="flex items-center justify-between border-b px-4 py-2.5">
              <h2 id="h-cli" className="text-[13px] font-semibold">
                {t('v.ob_cli_title')}
              </h2>
              <span className="text-xs text-muted-foreground">{t('v.ob_cli_sub')}</span>
            </div>
            <div className="flex items-start gap-2 p-3">
              <pre id="cli" className="mono min-w-0 flex-1 rounded-md border bg-muted px-3 py-2 text-xs leading-5 whitespace-pre-wrap">
                {cliShown}
              </pre>
              <Button
                type="button"
                variant="ghost"
                size="compact"
                className="px-1.5"
                id="cp"
                aria-label={t('v.ob_cli_copy')}
                onClick={() => {
                  void navigator.clipboard?.writeText(cliShown).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1200);
                  });
                }}
              >
                <MorphStateIcon off="copy" on="tick" state={copied} />
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
