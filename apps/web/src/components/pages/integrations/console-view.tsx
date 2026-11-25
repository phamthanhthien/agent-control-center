'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Icon } from '@/components/acc/icon';
import { R, useRedact } from '@/components/acc/redact';
import type { ConsoleData } from '@/lib/data/integrations';

const AGENTS = ['Cursor', 'Kiro', 'Claude Code', 'Codex'];
const AGENT_ID: Record<string, string> = { Cursor: 'cursor', Kiro: 'kiro', 'Claude Code': 'claude-code', Codex: 'codex' };
const MODES = ['ask', 'agent', 'plan'];

function Seg({
  label,
  id,
  items,
  value,
  onChange,
  px,
}: {
  label: string;
  id: string;
  items: string[];
  value: string;
  onChange: (v: string) => void;
  px?: boolean;
}) {
  return (
    <div>
      <p className="lbl mb-1.5" id={id}>
        {label}
      </p>
      <div className="seg flex" role="group" aria-labelledby={id}>
        {items.map((item) => (
          <button
            key={item}
            type="button"
            className={`btn flex-1 justify-center ${px ? 'px-2' : ''}`.trim()}
            aria-pressed={value === item}
            onClick={() => onChange(item)}
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ConsoleView({ data }: { data: ConsoleData }) {
  const redactText = useRedact();
  const [repo, setRepo] = useState(data.repos[0] ?? '');
  const [agent, setAgent] = useState('Claude Code');
  const [mode, setMode] = useState('plan');
  const [saved, setSaved] = useState('');
  const [prompt, setPrompt] = useState('');
  const tokens = Math.ceil(prompt.length / 4);
  const cmd = `acc run --agent ${AGENT_ID[agent]} --repo ${repo || '<repo>'}${saved ? ` --prompt ${saved}` : ''}`;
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
          <section className="card p-4" aria-label="Run configuration">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="repo" className="lbl mb-1.5 block">
                  Repo{' '}
                  <Link
                    href={repo ? `/workspaces/${encodeURIComponent(repo)}` : '/workspaces'}
                    className="ml-1 tracking-normal text-primary normal-case hover:underline"
                  >
                    open detail
                  </Link>
                </label>
                <select id="repo" className="inp w-full" value={repo} onChange={(e) => setRepo(e.target.value)}>
                  {data.repos.map((id) => (
                    <option key={id} value={id}>
                      {redactText(id)}
                    </option>
                  ))}
                </select>
              </div>
              <Seg label="Agent" id="l-agent" items={AGENTS} value={agent} onChange={setAgent} px />
              <Seg label="Mode" id="l-mode" items={MODES} value={mode} onChange={setMode} />
            </div>
            <div className="mt-4">
              <p className="lbl mb-1.5">Context (attached rules and skills)</p>
              <ul className="flex flex-wrap items-center gap-1.5">
                <li>
                  <button type="button" className="btn h-7 px-2 text-xs" disabled title="Later phase">
                    <Icon n="plus" />
                    Add rule or skill
                  </button>
                </li>
              </ul>
            </div>
          </section>

          <section className="card" aria-labelledby="h-pr">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <h2 id="h-pr" className="text-[15px] font-semibold">
                Prompt
              </h2>
              <div className="flex items-center gap-2">
                <label htmlFor="sp" className="text-xs text-muted-foreground">
                  Saved prompts <span className="mono">registry/prompts/</span>
                </label>
                <select
                  id="sp"
                  className="inp"
                  value={saved}
                  onChange={(e) => {
                    setSaved(e.target.value);
                    const found = data.prompts.find((item) => item.id === e.target.value);
                    if (found) setPrompt(found.body);
                  }}
                >
                  <option value="">Choose…</option>
                  {data.prompts.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.id}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-3 p-4">
              <label htmlFor="prompt" className="sr-only">
                Prompt text
              </label>
              <textarea
                id="prompt"
                rows={5}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="mono w-full rounded-md border border-input bg-transparent p-3 text-[12.5px] placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  <span className="kbd">⌘</span> <span className="kbd">Enter</span> to run · tokens ≈ <span className="mono">{tokens}</span> (rules 0, prompt{' '}
                  {tokens})
                </p>
                <div className="flex items-center gap-2">
                  <button type="button" className="btn" disabled title="Later phase">
                    <Icon n="stop" />
                    Stop
                  </button>
                  <button type="button" className="btn btn-p" disabled title="Later phase">
                    <Icon n="play" />
                    Run
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section className="card overflow-hidden" aria-labelledby="h-out">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-3">
                <h2 id="h-out" className="text-[15px] font-semibold">
                  Output
                </h2>
                <span className="chip st-disabled">
                  <Icon n="minus" />
                  Idle
                </span>
              </div>
            </div>
            <div className="max-h-[460px] space-y-3 overflow-auto p-4 text-[13px]" aria-live="polite">
              <p className="text-muted-foreground">No session yet. Output appears here once agents can run from the dashboard (later phase).</p>
            </div>
          </section>
        </div>

        <aside className="card h-fit" aria-labelledby="h-hi">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-hi" className="text-[15px] font-semibold">
              Session history
            </h2>
          </div>
          <ul className="divide-y">
            <li className="px-4 py-2.5 text-xs text-muted-foreground">No sessions yet.</li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
