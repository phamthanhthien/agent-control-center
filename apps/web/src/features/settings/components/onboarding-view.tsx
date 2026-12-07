'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Tag } from '@acc/ui/components/tag';
import { Button } from '@acc/ui/components/button';
import { cn } from '@acc/ui/lib/utils';
import { FormSelect } from '@/components/common/form-select';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@acc/ui/components/radio-group';
import { Card } from '@acc/ui/components/card';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { StatusBadge } from '@/components/common/status-badge';
import { SoonButton } from '@/components/common/soon-button';
import { Icon } from '@/components/common/icon';
import { MorphStateIcon } from '@/components/common/morph-state-icon';
import { R, useRedact } from '@/components/common/redact';
import { runInit } from '@/lib/server/actions';
import type { OnboardingData, ToolRow } from '@/lib/server/system';

const STEPS = ['Machine', 'Tools', 'Registry', 'First workspace', 'Targets', 'Finish'];

const TARGETS = [
  { id: 'cursor', label: 'Cursor', tool: 'cursor', path: '.cursor/rules/acc/*.mdc', pathMono: true },
  { id: 'kiro', label: 'Kiro', tool: 'kiro', path: '.kiro/steering/acc-*.md', pathMono: true },
  { id: 'agents-md', label: 'AGENTS.md', tool: null, path: 'AGENTS.md (overview mode)', pathMono: true },
  { id: 'claude-code', label: 'Claude Code', tool: 'claude-code', path: 'Off by default (T3)', pathMono: false },
  { id: 'codex', label: 'Codex', tool: 'codex', path: 'Off by default (T3)', pathMono: false },
  { id: 'hermes', label: 'Hermes Agent', tool: 'hermes', path: 'Off by default: MCP in ~/.hermes/config.yaml', pathMono: false },
] as const;

function Found({ ok, className }: { ok: boolean; className?: string }) {
  return ok ? (
    <StatusBadge kind="synced" className={className}>
      <Icon n="check" />
      Found
    </StatusBadge>
  ) : (
    <StatusBadge kind="disabled" className={className}>
      <Icon n="minus" />
      Not found
    </StatusBadge>
  );
}

function ToolLine({ tool }: { tool: ToolRow }) {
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

function baseName(p: string) {
  return (
    p
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? ''
  );
}

export function OnboardingView({ data }: { data: OnboardingData }) {
  const redactText = useRedact();
  const router = useRouter();
  const [s, setS] = useState(0);
  const [regPath, setRegPath] = useState(data.registry.path);
  const [regMode, setRegMode] = useState<'existing' | 'template'>('existing');
  const [wsPath, setWsPath] = useState(data.workspace.path);
  const [profile, setProfile] = useState(data.defaults.profile);
  const [delivery, setDelivery] = useState(data.defaults.delivery);
  const [content, setContent] = useState(data.defaults.content);
  const [targets, setTargets] = useState<Record<string, boolean>>(() => Object.fromEntries(TARGETS.map((t) => [t.id, data.targets[t.id] ?? false])));
  const [dry, setDry] = useState(true);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const found = new Map(data.tools.map((t) => [t.key, t.found]));
  const ws = baseName(wsPath);
  const chosen = TARGETS.filter((t) => targets[t.id]);
  const chosenIds = chosen.map((t) => t.id).join(' ');
  const initLine = `acc init --registry ${regPath}`;
  const tgtLine = ws && chosenIds ? `acc target enable ${chosenIds} --workspace ${ws}` : '';
  const toolsFound = data.tools.filter((t) => t.found).map((t) => t.key);
  const CLI: string[][] = [
    ['acc init'],
    ['acc init', `# tools detected: ${toolsFound.join(', ') || 'none'}`],
    [initLine],
    [initLine],
    [initLine, tgtLine].filter(Boolean),
    [initLine, tgtLine, ...(ws && dry ? [`acc sync ${ws} --dry-run`] : []), ...(ws ? [`acc sync ${ws}`] : [])].filter(Boolean),
  ];
  const cli = (CLI[s] ?? []).join('\n');
  const cliShown = redactText(cli);

  const panels = [
    /* 0 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">1. Machine</h2>
        <p className="text-xs text-muted-foreground">Detected automatically. You cannot edit these values.</p>
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-[auto_1fr]">
        <span className="grid size-12 place-items-center rounded-lg border bg-muted">
          <Icon n="laptop" className="size-6" />
        </span>
        <div>
          <div className="flex items-center gap-2">
            <b className="mono text-[15px]">{data.machine ? <R kind="machine">{data.machine.hostname}</R> : '—'}</b>
            {data.machine ? (
              <StatusBadge kind="synced">
                <Icon n="check" />
                Detected
              </StatusBadge>
            ) : (
              <StatusBadge kind="disabled">
                <Icon n="minus" />
                Not detected yet
              </StatusBadge>
            )}
          </div>
          <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-muted-foreground">Operating system</dt>
            <dd>{data.machine?.os ?? '—'}</dd>
            <dt className="text-muted-foreground">Machine id</dt>
            <dd className="mono">{data.machine ? <R kind="machine">{data.machine.machineId}</R> : '—'}</dd>
            <dt className="text-muted-foreground">Home</dt>
            <dd className="mono">{data.machine?.home ?? '—'}</dd>
            <dt className="text-muted-foreground">Node</dt>
            <dd className="mono">{data.machine?.node ?? '—'}</dd>
          </dl>
        </div>
      </div>
      <p className="border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
        The machine id lets ACC tell your laptops apart in{' '}
        <Link href="/settings/machines" className="text-primary hover:underline">
          Machines
        </Link>
        . It is stored only in <span className="mono">~/.acc/acc.db</span>.
      </p>
    </>,
    /* 1 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">2. Tools</h2>
        <p className="text-xs text-muted-foreground">ACC found these on this machine. Missing tools can be installed later; nothing is installed now.</p>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Tool</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Version</TableHead>
            <TableHead>Location</TableHead>
            <TableHead>Note</TableHead>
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
        <h2 className="text-[15px] font-semibold">3. Registry</h2>
        <p className="text-xs text-muted-foreground">The folder that holds rules, skills, prompts, agents and MCP config. It is a git repo you own.</p>
      </div>
      <div className="space-y-3 p-4">
        <RadioGroup
          value={regMode}
          onValueChange={(v) => setRegMode(v as 'existing' | 'template')}
          className="grid gap-2 md:grid-cols-2"
          aria-label="Registry source"
        >
          <Label className="opt">
            <RadioGroupItem value="existing" className="mt-0.5" />
            <span>
              <b>Use an existing registry</b>
              <span className="block text-xs text-muted-foreground">
                Point to a folder that already has <span className="mono">rules/</span>
              </span>
            </span>
          </Label>
          <Label className="opt">
            <RadioGroupItem value="template" className="mt-0.5" />
            <span>
              <b>Create from template</b>
              <span className="block text-xs text-muted-foreground">
                Starter rules, 1 skill, bootstrap. Runs <span className="mono">git init</span>
              </span>
            </span>
          </Label>
        </RadioGroup>
        <Label className="block text-xs font-medium">
          Registry path
          <div className="mt-1 flex gap-2">
            <Input className="mono flex-1" value={regPath} onChange={(e) => setRegPath(e.target.value)} aria-describedby="reg-ok" />
            <SoonButton hint="A browser cannot open a folder picker. Type the path.">Browse…</SoonButton>
          </div>
        </Label>
        <p id="reg-ok" className="flex items-center gap-2 text-xs">
          {data.registry.valid ? (
            <>
              <StatusBadge kind="synced">
                <Icon n="check" />
                Valid
              </StatusBadge>
              <span className="text-muted-foreground">
                {data.registry.counts} · <span className="mono">rules@{data.registry.version}</span>
              </span>
            </>
          ) : (
            <StatusBadge kind="error">
              <Icon n="x" />
              Not found
            </StatusBadge>
          )}
        </p>
      </div>
    </>,
    /* 3 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">4. First workspace</h2>
        <p className="text-xs text-muted-foreground">
          A workspace is one repo that receives rules. Add it with the{' '}
          <Link href="/workspaces#add" className="text-primary hover:underline">
            Add workspace
          </Link>{' '}
          dialog on the Workspaces page: it lets you browse to the repo, registers it and syncs it at once.
        </p>
      </div>
      <div className="space-y-3 p-4">
        <Label className="block text-xs font-medium">
          Repo path
          <div className="mt-1 flex gap-2">
            <Input className="mono flex-1" value={wsPath} onChange={(e) => setWsPath(e.target.value)} placeholder="~/work/my-repo" />
            <SoonButton hint="A browser cannot open a folder picker. Type the path.">Browse…</SoonButton>
          </div>
        </Label>
        <div className="rounded-md border p-3 text-[13px]">
          <p className="lbl mb-2">Detected</p>
          <div className="flex flex-wrap gap-1.5">
            {data.workspace.stack.length ? (
              data.workspace.stack.map((tag) => <Tag key={tag}>{tag}</Tag>)
            ) : (
              <span className="text-xs text-muted-foreground">Nothing detected yet</span>
            )}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {data.workspace.summary ? <R>{data.workspace.summary}</R> : 'No git repo detected for this path.'}
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {data.profiles.length > 0 ? (
            <Label className="block text-xs font-medium">
              Profile
              <FormSelect
                value={profile}
                triggerClassName="mt-1 w-full"
                onValueChange={setProfile}
                options={data.profiles.map((p) => ({ value: p, label: p }))}
              />
            </Label>
          ) : null}
          <Label className="block text-xs font-medium">
            Delivery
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
            Content mode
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
        <h2 className="text-[15px] font-semibold">5. Targets</h2>
        <p className="text-xs text-muted-foreground">
          Which agents get files in this workspace. Tools found in step 2 are pre-selected. Change them later on the{' '}
          <Link href="/settings/ai-tools" className="text-primary hover:underline">
            Targets page
          </Link>
          .
        </p>
      </div>
      <div className="grid gap-2 p-4 md:grid-cols-2">
        {TARGETS.map((t) => (
          <Label key={t.id} className="opt">
            <Checkbox checked={targets[t.id] ?? false} onCheckedChange={(next) => setTargets({ ...targets, [t.id]: next === true })} className="mt-0.5" />
            <span className="flex-1">
              <b>{t.label}</b>
              {t.tool ? (
                <>
                  {' '}
                  <Found ok={found.get(t.tool) ?? false} className="ml-1" />
                </>
              ) : null}
              <span className={`${t.pathMono ? 'mono' : ''} block text-xs text-muted-foreground`}>{t.path}</span>
            </span>
          </Label>
        ))}
      </div>
    </>,
    /* 5 */
    <>
      <div className="border-b px-4 py-3">
        <h2 className="text-[15px] font-semibold">6. Finish</h2>
        <p className="text-xs text-muted-foreground">Review, then initialise. A dry run lists every file before writing.</p>
      </div>
      <dl className="grid grid-cols-[9rem_1fr] gap-y-2 p-4 text-[13px]">
        <dt className="text-muted-foreground">Machine</dt>
        <dd className="mono">{data.machine ? <R>{`${data.machine.hostname} · ${data.machine.machineId}`}</R> : '—'}</dd>
        <dt className="text-muted-foreground">Database</dt>
        <dd className="mono">~/.acc/acc.db ({data.dbExists ? 'exists' : 'new'})</dd>
        <dt className="text-muted-foreground">Registry</dt>
        <dd className="mono">{regPath || '—'}</dd>
        <dt className="text-muted-foreground">Workspace</dt>
        <dd className="mono">{ws ? <R>{[ws, profile, delivery, content].filter(Boolean).join(' · ')}</R> : '—'}</dd>
        <dt className="text-muted-foreground">Targets</dt>
        <dd>{chosen.map((t) => t.label).join(', ') || '—'}</dd>
      </dl>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-3">
        <Label className="flex items-center gap-2 text-[13px]">
          <Checkbox checked={dry} onCheckedChange={(next) => setDry(next === true)} />
          Run a dry-run sync first
        </Label>
        <span className="ml-auto"></span>
        {result && !result.ok ? (
          <span role="status" className="text-xs text-error">
            {result.message}
          </span>
        ) : null}
        <Button
          type="button"
          variant="default"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await runInit();
              setResult(res);
              if (res.ok) router.push('/');
            })
          }
        >
          <Icon n="rocket" />
          Initialise and open Overview
        </Button>
      </div>
    </>,
  ];

  return (
    <div data-page="onboarding" className="mx-auto max-w-[1100px] space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Welcome to Agent Control Center</h1>
        <p className="text-[13px] text-muted-foreground">
          First run. This wizard does what <span className="mono">acc init</span> does, one step at a time. Nothing is written until the last step.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <Card size="flat" render={<nav />} className="h-fit space-y-0.5 p-2" aria-label="Steps" id="steps">
          {STEPS.map((name, i) => (
            <Button
              key={name}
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
              {name}
            </Button>
          ))}
        </Card>

        <div className="space-y-4">
          <Card size="flat" render={<section />} id="panel" aria-live="polite">
            {panels[s]}
          </Card>

          <div className="flex items-center justify-between">
            <Button
              type="button"
              variant="secondary"
              id="back"
              disabled={s === 0}
              style={{ opacity: s === 0 ? 0.5 : 1 }}
              onClick={() => setS((v) => Math.max(0, v - 1))}
            >
              <Icon n="chev" className="rotate-180" />
              Back
            </Button>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground" id="count">
                Step {s + 1} of {STEPS.length}
              </span>
              <Button
                type="button"
                variant="default"
                id="next"
                style={{ display: s === STEPS.length - 1 ? 'none' : '' }}
                onClick={() => setS((v) => Math.min(STEPS.length - 1, v + 1))}
              >
                Continue
                <Icon n="chev" />
              </Button>
            </div>
          </div>

          <Card size="flat" render={<section />} aria-labelledby="h-cli">
            <div className="flex items-center justify-between border-b px-4 py-2.5">
              <h2 id="h-cli" className="text-[13px] font-semibold">
                CLI equivalent
              </h2>
              <span className="text-xs text-muted-foreground">Example commands for the choices so far</span>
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
                aria-label="Copy commands"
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
