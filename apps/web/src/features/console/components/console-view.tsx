'use client';

import Link from 'next/link';
import { useState } from 'react';
import { FormSelect } from '@/components/common/form-select';
import { Segmented } from '@/components/common/segmented';
import { Label } from '@acc/ui/components/label';
import { Textarea } from '@acc/ui/components/textarea';
import { Card } from '@acc/ui/components/card';
import { Icon } from '@/components/common/icon';
import { StatusBadge } from '@/components/common/status-badge';
import { R, useRedact } from '@/components/common/redact';
import { SoonButton } from '@/components/common/soon-button';
import { useEnabledAgents } from '@/components/layout/enabled-agents';
import { agentLabel } from '@/lib/agents';
import type { ConsoleData } from '@/lib/server/integrations';

const MODES = ['ask', 'agent', 'plan'];

function Seg({ label, id, items, value, onChange }: { label: string; id: string; items: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <p className="lbl mb-1.5" id={id}>
        {label}
      </p>
      <Segmented
        value={value}
        onValueChange={onChange}
        options={items.map((item) => ({ value: item, label: item }))}
        aria-labelledby={id}
        className="flex w-full"
      />
    </div>
  );
}

export function ConsoleView({ data }: { data: ConsoleData }) {
  const redactText = useRedact();
  const [repo, setRepo] = useState(data.repos[0] ?? '');
  // Only the tools that are switched on can be picked; the labels map back to ids for the command line.
  const enabled = useEnabledAgents();
  const agentIds = new Map(enabled.ids.map((id) => [agentLabel(id), id]));
  const agentNames = [...agentIds.keys()];
  const [picked, setAgent] = useState('Claude Code');
  const agent = agentIds.has(picked) ? picked : (agentNames[0] ?? '');
  const [mode, setMode] = useState('plan');
  const [saved, setSaved] = useState('');
  const [prompt, setPrompt] = useState('');
  const tokens = Math.ceil(prompt.length / 4);
  const cmd = `acc run --agent ${agentIds.get(agent) ?? '<agent>'} --repo ${repo || '<repo>'}${saved ? ` --prompt ${saved}` : ''}`;
  return (
    <div data-page="console" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">Agent console</h1>
          <p className="text-[13px] text-muted-foreground">Run a saved prompt against one repo with one agent. Rules and skills are attached as context.</p>
        </div>
        <span className="mono hidden text-xs text-muted-foreground lg:inline">
          <R>{cmd}</R>
        </span>
      </div>

      <div className="flex items-start gap-3 rounded-lg border border-primary/30 bg-primary/10 px-4 py-3" role="note">
        <Icon n="info" className="mt-0.5 text-primary" />
        <p className="text-[13px]">
          <b>Later phase.</b> Executing agents from the dashboard is not part of Phase 1. This screen shows the intended layout; nothing is run and no sessions
          are recorded yet.
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          <Card size="flat" render={<section />} className="p-4" aria-label="Run configuration">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <Label htmlFor="repo" className="lbl mb-1.5 block">
                  Repo{' '}
                  <Link
                    href={repo ? `/workspaces/${encodeURIComponent(repo)}` : '/workspaces'}
                    className="ml-1 tracking-normal text-primary normal-case hover:underline"
                  >
                    open detail
                  </Link>
                </Label>
                <FormSelect
                  id="repo"
                  value={repo}
                  triggerClassName="w-full"
                  onValueChange={setRepo}
                  options={data.repos.map((id) => ({ value: id, label: redactText(id) }))}
                />
              </div>
              <Seg label="Agent" id="l-agent" items={agentNames} value={agent} onChange={setAgent} />
              <Seg label="Mode" id="l-mode" items={MODES} value={mode} onChange={setMode} />
            </div>
            <div className="mt-4">
              <p className="lbl mb-1.5">Context (attached rules and skills)</p>
              <ul className="flex flex-wrap items-center gap-1.5">
                <li>
                  <SoonButton size="compact" hint="Later phase">
                    <Icon n="plus" />
                    Add rule or skill
                  </SoonButton>
                </li>
              </ul>
            </div>
          </Card>

          <Card size="flat" render={<section />} aria-labelledby="h-pr">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <h2 id="h-pr" className="text-[15px] font-semibold">
                Prompt
              </h2>
              <div className="flex items-center gap-2">
                <Label htmlFor="sp" className="text-xs text-muted-foreground">
                  Saved prompts <span className="mono">registry/prompts/</span>
                </Label>
                <FormSelect
                  id="sp"
                  value={saved}
                  allowEmpty
                  emptyLabel="Choose…"
                  onValueChange={(next) => {
                    setSaved(next);
                    const found = data.prompts.find((item) => item.id === next);
                    if (found) setPrompt(found.body);
                  }}
                  options={data.prompts.map((item) => ({ value: item.id, label: item.id }))}
                />
              </div>
            </div>
            <div className="space-y-3 p-4">
              <Label htmlFor="prompt" className="sr-only">
                Prompt text
              </Label>
              <Textarea id="prompt" rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} className="mono p-3 text-[12.5px]" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  <span className="kbd">⌘</span> <span className="kbd">Enter</span> to run · tokens ≈ <span className="mono">{tokens}</span> (rules 0, prompt{' '}
                  {tokens})
                </p>
                <div className="flex items-center gap-2">
                  <SoonButton hint="Later phase">
                    <Icon n="stop" />
                    Stop
                  </SoonButton>
                  <SoonButton variant="default" hint="Later phase">
                    <Icon n="play" />
                    Run
                  </SoonButton>
                </div>
              </div>
            </div>
          </Card>

          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-out">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-3">
                <h2 id="h-out" className="text-[15px] font-semibold">
                  Output
                </h2>
                <StatusBadge kind="disabled">
                  <Icon n="minus" />
                  Idle
                </StatusBadge>
              </div>
            </div>
            <div className="max-h-[460px] space-y-3 overflow-auto p-4 text-[13px]" aria-live="polite">
              <p className="text-muted-foreground">No session yet. Output appears here once agents can run from the dashboard (later phase).</p>
            </div>
          </Card>
        </div>

        <Card size="flat" render={<aside />} className="h-fit" aria-labelledby="h-hi">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-hi" className="text-[15px] font-semibold">
              Session history
            </h2>
          </div>
          <ul className="divide-y">
            <li className="px-4 py-2.5 text-xs text-muted-foreground">No sessions yet.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
