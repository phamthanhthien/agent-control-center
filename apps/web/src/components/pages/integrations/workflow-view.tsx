'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Icon, type IconName } from '@/components/acc/icon';
import { Tip } from '@/components/acc/tip';
import { HintLine, L } from '@/components/acc/i18n';
import { R } from '@/components/acc/redact';
import { useHash } from '@/components/shell';
import { S } from '@/lib/dict/sessions';
import { STAGES, type Stage } from '@/lib/stages';
import type { WorkflowFeature, WorkflowPageData, WorkflowSession } from '@/lib/sessions';
import { Clock, DayClock, TOOLS, toolInfo, useS, useSRich } from '@/components/pages/monitor/sessions-common';

type StageStatus = 'done' | 'cur' | 'wait' | 'skip';

const SC: Record<StageStatus, [cls: string, icon: IconName, key: string]> = {
  done: ['synced', 'check', 'w.st.done'],
  cur: ['running', 'loader', 'w.st.cur'],
  wait: ['disabled', 'clock', 'w.st.wait'],
  skip: ['disabled', 'minus', 'w.st.skip'],
};

const SS: Record<string, [cls: string, icon: IconName, key: string]> = {
  running: ['running', 'loader', 'w.ss.running'],
  idle: ['disabled', 'clock', 's.st.idle'],
  ended: ['synced', 'check', 'w.ss.ended'],
  error: ['error', 'x', 'w.ss.error'],
};

function stageStatus(f: WorkflowFeature, i: number): StageStatus {
  const cur = STAGES.indexOf(f.stage);
  if (f.stage === 'done') return STAGES[i] === 'clarify' && f.skipClarify ? 'skip' : 'done';
  if (STAGES[i] === 'clarify' && i < cur && f.skipClarify) return 'skip';
  return i < cur ? 'done' : i === cur ? 'cur' : 'wait';
}

function Chip({ status, live }: { status: StageStatus; live?: boolean }) {
  const s = useS();
  const [cls, icon, key] = SC[status];
  return (
    <span className={`chip st-${cls}`}>
      <Icon n={icon} className={status === 'cur' && live ? 'pulse' : ''} />
      {s(key)}
    </span>
  );
}

function Bar({ done, total, className }: { done: number; total: number; className?: string }) {
  const s = useS();
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className={`flex items-center gap-2 ${className ?? ''}`}>
      <div
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label={s('w.p.prog')}
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <span className="mono text-xs text-muted-foreground">{total ? `${done}/${total}` : '—'}</span>
    </div>
  );
}

function ToolIcon({ tool }: { tool: string }) {
  const [label, icon] = toolInfo(tool);
  return (
    <span className="inline-flex items-center" title={label}>
      <span className="grid size-6 place-items-center rounded-md border bg-muted text-muted-foreground">
        <Icon n={icon} />
      </span>
    </span>
  );
}

const toolsOf = (f: WorkflowFeature) => [...new Set(f.sessions.map((x) => x.tool))];
const ARTIFACT_OF: Record<Stage, string> = {
  specify: 'spec.md',
  clarify: 'spec.md',
  plan: 'plan.md',
  tasks: 'tasks.md',
  implement: 'tasks.md',
  converge: 'tasks.md',
  done: '',
};

function Pipeline({ feature }: { feature: WorkflowFeature | undefined }) {
  const s = useS();
  const rich = useSRich();
  return (
    <section className="card p-4" aria-labelledby="h-pipe">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="h-pipe" className="text-[15px] font-semibold">
          <L t={S['w.pipe']!} />
        </h2>
        <p className="text-xs text-muted-foreground">{feature ? rich('w.pipe.for', { f: <span className="mono">{feature.id}</span> }) : s('w.pipe.none')}</p>
      </div>
      <ol className="flex items-stretch gap-1 overflow-x-auto pb-2" aria-label="Stages">
        {STAGES.map((st, i) => {
          const status: StageStatus = feature ? stageStatus(feature, i) : 'wait';
          const art = ARTIFACT_OF[st];
          const have = feature && (status === 'done' || status === 'cur' || status === 'skip');
          return (
            <li key={st} className="flex items-center gap-1">
              <div
                className={`step ${status === 'cur' ? 'running' : ''} flex h-full w-40 flex-col gap-2 rounded-lg border bg-card p-3`}
                aria-current={status === 'cur' ? 'step' : undefined}
              >
                <span className="flex items-center justify-between">
                  <span className="mono text-[11px] text-muted-foreground">{i + 1}/7</span>
                  <Chip status={feature ? status : 'wait'} live={feature?.live} />
                </span>
                <b className="text-[13px]">{st}</b>
                <L t={S[`w.s.${st}`]!} className="text-xs text-muted-foreground" />
                {st === 'implement' && feature ? <Bar done={feature.tasksDone} total={feature.tasksTotal} /> : null}
                <span className="mono truncate text-[11px] text-muted-foreground">{art && have ? art : ''}</span>
              </div>
              {i < 6 ? <Icon n="chev" className="text-muted-foreground" /> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function SessionItem({ session }: { session: WorkflowSession }) {
  const s = useS();
  const [cls, icon, key] = SS[session.status] ?? SS.ended!;
  return (
    <li>
      <Link
        href={`/sessions/${encodeURIComponent(session.id)}`}
        className="flex items-center gap-2 px-3 py-2 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        <ToolIcon tool={session.tool} />
        <span className="min-w-0 flex-1">
          <span className="mono block truncate text-xs">{session.id}</span>
          <span className="block text-xs text-muted-foreground">
            <DayClock iso={session.startedAt} d={session.d} prefix="w" />
          </span>
        </span>
        <span className={`chip st-${cls}`}>
          <Icon n={icon} className={session.status === 'running' ? 'pulse' : ''} />
          {s(key)}
        </span>
        <Icon n="chev" className="text-muted-foreground" />
      </Link>
    </li>
  );
}

function Detail({ feature }: { feature: WorkflowFeature | undefined }) {
  const s = useS();
  if (!feature)
    return (
      <div className="border-b px-4 py-3">
        <h2 id="h-det" className="text-[15px] font-semibold">
          <L t={S['w.pipe.none']!} />
        </h2>
      </div>
    );
  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h2 id="h-det" className="mono truncate text-[14px] font-semibold">
          {feature.id}
        </h2>
        <Chip status={feature.stage === 'done' ? 'done' : 'cur'} live={feature.live} />
      </div>
      <div className="space-y-4 p-4 text-[13px]">
        <div>
          <L t={S['w.p.stage']!} as="p" className="lbl mb-1.5" />
          <p>
            <span className="mono">{feature.stage}</span> <span className="text-muted-foreground">· {s(`w.s.${feature.stage}`)}</span>
          </p>
          <L t={S['w.p.rule']!} as="p" className="mt-1 text-xs text-muted-foreground" />
        </div>
        <div>
          <L t={S['w.p.prog']!} as="p" className="lbl mb-1.5" />
          {feature.tasksTotal ? <Bar done={feature.tasksDone} total={feature.tasksTotal} /> : <p className="text-xs text-muted-foreground">{s('w.notasks')}</p>}
        </div>
        <div>
          <L t={S['w.p.art']!} as="p" className="lbl mb-1" />
          <p className="mb-1.5 text-xs text-muted-foreground">{s('w.p.art.n', { f: feature.id })}</p>
          <ul className="space-y-1">
            {feature.artifacts.map((a) => (
              <li key={a} className="mono flex items-center gap-1.5 text-xs">
                <Icon n="file" className="text-muted-foreground" />
                <span className="truncate">
                  specs/{feature.id}/{a}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <L t={S['w.p.sess']!} as="p" className="lbl mb-1" />
          <L t={S['w.p.sess.n']!} as="p" className="mb-1.5 text-xs text-muted-foreground" />
          {feature.sessions.length ? (
            <ul className="divide-y rounded-md border">
              {feature.sessions.map((x) => (
                <SessionItem key={x.id} session={x} />
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">{s('w.p.nosess')}</p>
          )}
        </div>
      </div>
    </>
  );
}

function agoText(s: ReturnType<typeof useS>, d: number) {
  return d === 0 ? s('w.ago.today') : d === 1 ? s('w.ago.yday') : s('w.ago.d', { n: d });
}

export function WorkflowView({ data }: { data: WorkflowPageData }) {
  const s = useS();
  const router = useRouter();
  const hash = useHash();
  const [q, setQ] = useState('');
  const [tool, setTool] = useState('');
  const [stage, setStage] = useState('');
  const wanted = useMemo(() => {
    try {
      return decodeURIComponent(hash.slice(1));
    } catch {
      return '';
    }
  }, [hash]);
  const selected = data.features.find((f) => f.id === wanted) ?? data.features[0];
  const rows = data.features.filter((f) => f.id.includes(q.toLowerCase()) && (!tool || toolsOf(f).includes(tool)) && (!stage || f.stage === stage));
  const tools = [...new Set([...Object.keys(TOOLS), ...data.features.flatMap(toolsOf)])];
  const pick = (id: string) => {
    history.replaceState(null, '', `#${encodeURIComponent(id)}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
  const none = data.features.length === 0;
  return (
    <div data-page="workflow" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            <L t={S['w.title']!} />
            <Tip k="spec_stage" />
          </h1>
          <HintLine t={S['hint.w.sub']!} className="text-[13px] text-muted-foreground" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="wrepo">
            {s('w.repo')}
          </label>
          <select
            id="wrepo"
            className="inp mono"
            value={data.repo ?? ''}
            onChange={(e) => router.push(`/workflow?ws=${encodeURIComponent(e.target.value)}`)}
            disabled={data.repos.length === 0}
          >
            {data.repos.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          {data.repo ? (
            <span className="mono hidden text-xs text-muted-foreground lg:inline">
              acc workflow status <R kind="repo">{data.repo}</R>
            </span>
          ) : null}
          <button className="btn" type="button" onClick={() => router.refresh()}>
            <Icon n="refresh" />
            <L t={S['w.refresh']!} />
          </button>
        </div>
      </div>

      <div className="flex items-start gap-3 rounded-lg border border-primary/30 bg-primary/10 px-4 py-2.5" role="note">
        <Icon n="info" className="mt-0.5 text-primary" />
        <L t={S['w.note']!} as="p" className="text-[13px]" />
      </div>

      <Pipeline feature={selected} />

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="card xl:order-2" aria-labelledby="h-det" aria-live="polite">
          <div>
            <Detail feature={selected} />
          </div>
        </section>

        <section className="card overflow-hidden xl:order-1 xl:col-span-2" aria-labelledby="h-feat">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <h2 id="h-feat" className="text-[15px] font-semibold">
              <L t={S['w.feat']!} /> <span className="mono">{data.repo ? <R kind="repo">{data.repo}</R> : '—'}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="inp w-44"
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={s('w.filter')}
                aria-label={s('w.filter')}
              />
              <label className="sr-only" htmlFor="fa">
                {s('w.tool')}
              </label>
              <select id="fa" className="inp" value={tool} onChange={(e) => setTool(e.target.value)}>
                <option value="">{s('w.all.tool')}</option>
                {tools.map((k) => (
                  <option key={k} value={k}>
                    {toolInfo(k)[0]}
                  </option>
                ))}
              </select>
              <label className="sr-only" htmlFor="fs">
                {s('w.stage')}
              </label>
              <select id="fs" className="inp" value={stage} onChange={(e) => setStage(e.target.value)}>
                <option value="">{s('w.all.stage')}</option>
                {STAGES.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <L t={S['w.c.feature']!} as="th" className="th" />
                  <L t={S['w.c.stage']!} as="th" className="th" />
                  <L t={S['w.c.tasks']!} as="th" className="th" />
                  <L t={S['w.c.sessions']!} as="th" className="th" />
                  <L t={S['w.c.tools']!} as="th" className="th" />
                  <L t={S['w.c.updated']!} as="th" className="th" />
                </tr>
              </thead>
              <tbody>
                {rows.map((f) => {
                  const cur = STAGES.indexOf(f.stage);
                  const go = () => pick(f.id);
                  return (
                    <tr
                      key={f.id}
                      className={`cursor-pointer hover:bg-accent/50 ${f.id === selected?.id ? 'bg-accent/40' : ''}`}
                      tabIndex={0}
                      aria-selected={f.id === selected?.id}
                      onClick={(e) => {
                        if (!(e.target as HTMLElement).closest('a')) go();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          go();
                        }
                      }}
                    >
                      <td className="td mono text-xs">{f.id}</td>
                      <td className="td">
                        <div className="flex items-center gap-0.5" title={f.stage} role="img" aria-label={f.stage}>
                          {STAGES.map((st, i) => (
                            <span
                              key={st}
                              className={`h-1.5 w-4 rounded-full ${i < cur || f.stage === 'done' ? 'bg-synced' : i === cur ? 'bg-running' : 'bg-muted'}`}
                            />
                          ))}
                        </div>
                        <span className="mono mt-0.5 block text-xs">{f.stage}</span>
                      </td>
                      <td className="td" style={{ minWidth: '9rem' }}>
                        <Bar done={f.tasksDone} total={f.tasksTotal} />
                      </td>
                      <td className="td text-[13px]">
                        {f.sessions.length ? (
                          <Link className="hover:underline" href={`/sessions/${encodeURIComponent(f.sessions[0]!.id)}`}>
                            {f.sessions.length === 1 ? s('w.sess1') : s('w.sess', { n: f.sessions.length })}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="td">
                        <span className="flex gap-1">
                          {toolsOf(f).length ? toolsOf(f).map((t) => <ToolIcon key={t} tool={t} />) : <span className="text-muted-foreground">—</span>}
                        </span>
                      </td>
                      <td className="td whitespace-nowrap text-muted-foreground">
                        {agoText(s, f.d)} <Clock iso={f.updatedAt} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.repo === null ? (
            <L t={S['w.norepo']!} as="div" className="px-4 py-6 text-center text-[13px] text-muted-foreground" />
          ) : none ? (
            <L t={S['w.nospecs']!} as="div" className="px-4 py-6 text-center text-[13px] text-muted-foreground" />
          ) : rows.length === 0 ? (
            <L t={S['w.none']!} as="div" className="px-4 py-6 text-center text-[13px] text-muted-foreground" />
          ) : null}
          <L t={S['w.foot']!} as="div" className="border-t px-4 py-2 text-xs text-muted-foreground" />
        </section>
      </div>
    </div>
  );
}
