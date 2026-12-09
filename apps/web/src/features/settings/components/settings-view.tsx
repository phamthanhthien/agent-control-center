'use client';

import Link from 'next/link';
import { Tag } from '@acc/ui/components/tag';
import { Input } from '@acc/ui/components/input';
import { Button } from '@acc/ui/components/button';
import { Card } from '@acc/ui/components/card';
import { StatusBadge } from '@/components/common/status-badge';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { CopyButton } from '@/components/common/copy-button';
import { Icon } from '@/components/common/icon';
import { FormSelect } from '@/components/common/form-select';
import { Segmented } from '@/components/common/segmented';
import { useV } from '@/lib/i18n/use-i18n';
import { R } from '@/components/common/redact';
import { L } from '@/lib/i18n/use-i18n';
import { StatusSwitch } from '@/components/common/status-switch';
import {
  setAgentLimit,
  setAutoArchiveDays,
  setContentRecording,
  setExperimentalAcp,
  setHandoffSummarizer,
  setHandoffSwitch,
  setTelemetryEnabled,
} from '@/lib/server/actions';
import { S } from '@/lib/i18n/sessions';
import { useState, useSyncExternalStore, useTransition } from 'react';
import { useTheme } from 'next-themes';
import { usePrefs } from '@/lib/prefs';
import { useEnabledAgents } from '@/components/layout/enabled-agents';
import { agentLabel } from '@/lib/agents';
import { useWipe } from '@acc/ui/components/language-toggler';
import { useSwitchLocale } from '@/lib/i18n/locale-sync';
import type { SettingsData } from '@/lib/server/system';

function ContentRow({ row }: { row: SettingsData['content'][number] }) {
  const [on, setOn] = useState(row.on);
  const [pending, start] = useTransition();
  const kb = row.bytes / 1024;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="mono text-[13px]">
        <R kind="repo">{row.workspace}</R>
      </span>
      <span className="text-xs text-muted-foreground">
        {row.sessions} sessions · {row.records} records · {kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`}
      </span>
      <StatusSwitch
        className="ml-auto"
        checked={on}
        aria-label={`Session content for ${row.workspace}`}
        disabled={pending}
        onCheckedChange={(next) => {
          setOn(next);
          start(async () => {
            const result = await setContentRecording(row.workspace, next);
            if (!result.ok) setOn(!next);
          });
        }}
      />
    </li>
  );
}

/** `experimental.acp`: the Agents page, the approval badge and `acc run`. Off by default. */
/** Keyed by the server value, so a refresh after a change from the CLI shows the real state. */
function TelemetrySwitch({ on }: { on: boolean }) {
  return <TelemetrySwitchInner key={on ? 'on' : 'off'} initial={on} />;
}

function TelemetrySwitchInner({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  return (
    <Card size="flat" render={<section />} aria-labelledby="h-pri">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="max-w-xl min-w-0">
          <h2 id="h-pri" className="text-[13px] font-medium">
            Telemetry
          </h2>
          <p className="text-xs text-muted-foreground">
            Record agent sessions and MCP calls in the local database. Prompts and code are recorded separately, see Session content below. Nothing leaves this
            machine. Same switch as <span className="mono">acc telemetry on|off</span>; off stops the hooks and the MCP server from recording.
          </p>
          {message ? (
            <p className="mt-1 text-xs text-destructive" role="alert">
              {message}
            </p>
          ) : null}
        </div>
        <StatusSwitch
          checked={on}
          data-pref="telemetry"
          aria-label="Telemetry"
          disabled={pending}
          onCheckedChange={(next) => {
            setOn(next);
            setMessage('');
            start(async () => {
              const result = await setTelemetryEnabled(next);
              if (!result.ok) {
                setOn(!next);
                setMessage(result.message);
              }
            });
          }}
        />
      </div>
    </Card>
  );
}

function AcpSwitch({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  return (
    <Card size="flat" render={<section />} aria-labelledby="h-acp">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="max-w-xl min-w-0">
          <h2 id="h-acp" className="flex items-center gap-2 text-[13px] font-medium">
            Run agents from the dashboard
            <Tag>experimental</Tag>
          </h2>
          <p className="text-xs text-muted-foreground">
            Adds an Agents page where you chat with Kiro or Cursor over the Agent Client Protocol, watch the steps live and approve risky actions, and the{' '}
            <span className="mono">acc run</span> command. Off by default; sessions are recorded in Sessions.
          </p>
          {message ? (
            <p className="mt-1 text-xs text-destructive" role="alert">
              {message}
            </p>
          ) : null}
        </div>
        <StatusSwitch
          checked={on}
          aria-label="Run agents from the dashboard"
          disabled={pending}
          onCheckedChange={(next) => {
            setOn(next);
            setMessage('');
            start(async () => {
              const result = await setExperimentalAcp(next);
              if (!result.ok) {
                setOn(!next);
                setMessage(result.message);
              }
            });
          }}
        />
      </div>
    </Card>
  );
}

/** The most agents ACC runs at once, child sessions counted (`experimental.acpMaxHosts`). */
function AgentLimit({ initial }: { initial: number }) {
  const v = useV();
  const [value, setValue] = useState(String(initial));
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const number = Number(value);
  const valid = Number.isInteger(number) && number >= 1 && number <= 20;
  return (
    <Card size="flat" render={<section />} aria-labelledby="h-hosts">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="max-w-xl min-w-0">
          <h2 id="h-hosts" className="text-[13px] font-medium">
            {v('set_hosts_title')}
          </h2>
          <p className="text-xs text-muted-foreground">{v('set_hosts_hint')}</p>
          {message ? (
            <p className={`mt-1 text-xs ${message.ok ? 'text-muted-foreground' : 'text-destructive'}`} role={message.ok ? 'status' : 'alert'}>
              {message.text}
            </p>
          ) : null}
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) return;
            setMessage(null);
            start(async () => {
              const result = await setAgentLimit(number);
              setMessage({ ok: result.ok, text: result.ok ? v('set_hosts_saved') : result.message });
            });
          }}
        >
          <Input
            type="number"
            min={1}
            max={20}
            step={1}
            inputMode="numeric"
            className="w-20"
            value={value}
            aria-label={v('set_hosts_label')}
            aria-invalid={!valid}
            data-pref="acp-max-hosts"
            onChange={(event) => setValue(event.target.value)}
          />
          <Button type="submit" size="compact" disabled={pending || !valid || number === initial}>
            {v('set_hosts_save')}
          </Button>
        </form>
      </div>
    </Card>
  );
}

/** Archive ended Agents sessions after N days (`experimental.acpAutoArchiveDays`). 0 is off. */
function AutoArchive({ initial }: { initial: number }) {
  const v = useV();
  const [value, setValue] = useState(String(initial));
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const number = Number(value);
  const valid = value.trim() !== '' && Number.isInteger(number) && number >= 0 && number <= 365;
  return (
    <Card size="flat" render={<section />} aria-labelledby="h-archive">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="max-w-xl min-w-0">
          <h2 id="h-archive" className="text-[13px] font-medium">
            {v('set_archive_title')}
          </h2>
          <p className="text-xs text-muted-foreground">{v('set_archive_hint')}</p>
          {message ? (
            <p className={`mt-1 text-xs ${message.ok ? 'text-muted-foreground' : 'text-destructive'}`} role={message.ok ? 'status' : 'alert'}>
              {message.text}
            </p>
          ) : null}
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) return;
            setMessage(null);
            start(async () => {
              const result = await setAutoArchiveDays(number);
              setMessage({ ok: result.ok, text: result.ok ? v('set_hosts_saved') : result.message });
            });
          }}
        >
          <Input
            type="number"
            min={0}
            max={365}
            step={1}
            inputMode="numeric"
            className="w-20"
            value={value}
            aria-label={v('set_archive_label')}
            aria-invalid={!valid}
            data-pref="acp-auto-archive-days"
            onChange={(event) => setValue(event.target.value)}
          />
          <Button type="submit" size="compact" disabled={pending || !valid || number === initial}>
            {v('set_hosts_save')}
          </Button>
        </form>
      </div>
    </Card>
  );
}

type HandoffSwitchProps = { workspace: string; field: 'enabled' | 'inject'; on: boolean; label: string };

/** Keyed by the server value, so a change that moves other switches (the global one) resets them without an effect. */
function HandoffSwitch(props: HandoffSwitchProps) {
  return <HandoffSwitchInner key={props.on ? 'on' : 'off'} {...props} />;
}

function HandoffSwitchInner({ workspace, field, on: initial, label }: HandoffSwitchProps) {
  const [on, setOn] = useState(initial);
  const [pending, start] = useTransition();
  return (
    <StatusSwitch
      checked={on}
      aria-label={label}
      data-handoff-switch={`${workspace}:${field}`}
      disabled={pending}
      onCheckedChange={(next) => {
        setOn(next);
        start(async () => {
          const result = await setHandoffSwitch(workspace, field, next);
          if (!result.ok) setOn(!next);
        });
      }}
    />
  );
}

const HF = {
  title: { en: 'Session handoff', vi: 'Bàn giao phiên' },
  hint: {
    en: 'ACC keeps a short brief per repo and branch, so a new session on another account or tool can pick up unfinished work. It stays on this machine and secrets are redacted.',
    vi: 'ACC giữ một bản tóm tắt ngắn cho từng repo và nhánh, để phiên mới ở tài khoản hay tool khác làm tiếp được việc đang dở. Chỉ nằm trên máy này, secret đã được che.',
  },
  on: { en: 'Keep handoffs', vi: 'Lưu bản bàn giao' },
  onHint: {
    en: 'Off stops new handoffs and deletes the stored ones.',
    vi: 'Tắt sẽ dừng tạo bản bàn giao mới và xoá các bản đã lưu.',
  },
  inject: { en: 'Print the handoff into new sessions', vi: 'Đưa bản bàn giao vào phiên mới' },
  injectHint: {
    en: 'On by default for the four main repos. Needs the ACC hooks. Off means agents only see it when they call resume_context.',
    vi: 'Bật sẵn cho bốn repo chính. Cần hook của ACC. Tắt thì agent chỉ thấy khi gọi resume_context.',
  },
  summarize: { en: 'Tool that writes the summary', vi: 'Tool viết phần tóm tắt' },
  summarizeHint: {
    en: 'Used by acc handoff write --summarize. The tool reads a redacted excerpt of the last session and writes goal, done, decisions and next step. It uses one credit of that tool and counts against the daily LLM limit. Never runs on its own.',
    vi: 'Dùng cho acc handoff write --summarize. Tool đọc một đoạn trích đã che secret của phiên cuối rồi viết mục tiêu, đã làm, quyết định và bước tiếp theo. Tốn một credit của tool đó và tính vào giới hạn LLM mỗi ngày. Không tự chạy.',
  },
  perRepo: { en: 'Per repo', vi: 'Theo repo' },
  repoOn: { en: 'Handoff', vi: 'Bàn giao' },
  repoInject: { en: 'Inject', vi: 'Đưa vào phiên' },
};

function SummarizerSelect({ value, label }: { value: 'kiro' | 'cursor' | 'off'; label: string }) {
  const [current, setCurrent] = useState<string>(value);
  // The summary runs through the CLI of Kiro or Cursor: offer the ones that are switched on, and the one chosen now.
  const agents = useEnabledAgents();
  const choices = (['kiro', 'cursor'] as const).filter((id) => agents.has(id) || id === value);
  const [pending, start] = useTransition();
  return (
    <FormSelect
      aria-label={label}
      value={current}
      disabled={pending}
      onValueChange={(next) => {
        const before = current;
        setCurrent(next);
        start(async () => {
          const result = await setHandoffSummarizer(next);
          if (!result.ok) setCurrent(before);
        });
      }}
      options={[...choices.map((id) => ({ value: id, label: agentLabel(id) })), { value: 'off', label: 'Off' }]}
    />
  );
}

function HandoffSection({ data }: { data: SettingsData['handoff'] }) {
  const lang = usePrefs()[0].locale;
  const t = (k: keyof typeof HF) => HF[k][lang] ?? HF[k].en;
  return (
    <Card size="flat" render={<section />} aria-labelledby="h-handoff-pri">
      <div className="border-b px-4 py-3">
        <h2 id="h-handoff-pri" className="text-[15px] font-semibold">
          {t('title')}
        </h2>
        <p className="max-w-2xl text-xs text-muted-foreground">{t('hint')}</p>
      </div>
      <div className="divide-y">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div className="max-w-xl min-w-0">
            <p className="text-[13px] font-medium">{t('on')}</p>
            <p className="text-xs text-muted-foreground">{t('onHint')}</p>
          </div>
          <HandoffSwitch workspace="*" field="enabled" on={data.enabled} label={t('on')} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div className="max-w-xl min-w-0">
            <p className="text-[13px] font-medium">{t('inject')}</p>
            <p className="text-xs text-muted-foreground">{t('injectHint')}</p>
          </div>
          <HandoffSwitch workspace="*" field="inject" on={data.inject} label={t('inject')} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div className="max-w-xl min-w-0">
            <p className="text-[13px] font-medium">{t('summarize')}</p>
            <p className="text-xs text-muted-foreground">{t('summarizeHint')}</p>
          </div>
          <SummarizerSelect value={data.summarizeTool} label={t('summarize')} />
        </div>
      </div>
      {data.repos.length > 0 ? (
        <>
          <p className="lbl border-t px-4 pt-3">{t('perRepo')}</p>
          <ul className="divide-y">
            {data.repos.map((repo) => (
              <li key={repo.workspace} className="flex flex-wrap items-center gap-4 px-4 py-2.5">
                <span className="mono text-[13px]">
                  <R kind="repo">{repo.workspace}</R>
                </span>
                <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                  {t('repoOn')}
                  <HandoffSwitch workspace={repo.workspace} field="enabled" on={repo.enabled} label={`${t('repoOn')} ${repo.workspace}`} />
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {t('repoInject')}
                  <HandoffSwitch workspace={repo.workspace} field="inject" on={repo.inject} label={`${t('repoInject')} ${repo.workspace}`} />
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  );
}

export type SettingsPart = 'display' | 'privacy' | 'system' | 'about';

/** Settings pages that are built from the old single Settings page: Display, Privacy, Paths & database, About. */
export function SettingsView({ data, part }: { data: SettingsData; part: SettingsPart }) {
  const v = useV();
  const [prefs, setPrefs] = usePrefs();
  const wipe = useWipe();
  const switchLocale = useSwitchLocale();
  const { theme: savedTheme, setTheme } = useTheme();
  // next-themes reads localStorage on the client's first render; show the pressed state only after mount.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  const theme = mounted ? (savedTheme ?? 'system') : null;
  const title = v(part === 'display' ? 'di_title' : part === 'privacy' ? 'pr_title' : part === 'system' ? 'sy_title' : 'ab_title');
  const sub = v(part === 'display' ? 'di_sub' : part === 'privacy' ? 'pr_sub' : part === 'system' ? 'sy_sub' : 'ab_sub');
  const { machine, sample } = data;
  return (
    <div data-page="settings" className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-[13px] text-muted-foreground">{sub}</p>
      </div>

      {/* Appearance */}
      {part === 'display' ? (
        <Card size="flat" render={<section />} aria-labelledby="h-app">
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <Icon n="sun" />
            <h2 id="h-app" className="text-[15px] font-semibold">
              Appearance
            </h2>
          </div>
          <div className="divide-y">
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Theme</p>
                <p className="text-xs text-muted-foreground">
                  System follows the OS (<span className="mono">prefers-color-scheme</span>) and is the default. Light and Dark override it.
                </p>
              </div>
              <Segmented
                value={theme ?? ''}
                onValueChange={setTheme}
                aria-label="Theme"
                options={[
                  {
                    value: 'system',
                    label: (
                      <>
                        <Icon n="monitor" />
                        System
                      </>
                    ),
                  },
                  {
                    value: 'light',
                    label: (
                      <>
                        <Icon n="sun" />
                        Light
                      </>
                    ),
                  },
                  {
                    value: 'dark',
                    label: (
                      <>
                        <Icon n="moon" />
                        Dark
                      </>
                    ),
                  },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Language</p>
                <p className="text-xs text-muted-foreground">
                  Vietnamese and English. The sidebar and top bar switch on every page.{' '}
                  <Link href="/" className="text-primary hover:underline">
                    Overview
                  </Link>{' '}
                  shows a fully translated page.
                </p>
              </div>
              <Segmented
                value={prefs.locale}
                onValueChange={(next) => void wipe(() => switchLocale(next as typeof prefs.locale))}
                aria-label="Language"
                options={[
                  {
                    value: 'vi',
                    label: (
                      <>
                        <Icon n="globe" />
                        Tiếng Việt
                      </>
                    ),
                  },
                  {
                    value: 'en',
                    label: (
                      <>
                        <Icon n="globe" />
                        English
                      </>
                    ),
                  },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Density</p>
                <p className="text-xs text-muted-foreground">Table row height: Default 40 px, Compact 32 px. Try it, then open any table.</p>
              </div>
              <Segmented
                value={prefs.density}
                onValueChange={(next) => setPrefs({ density: next as typeof prefs.density })}
                aria-label="Density"
                options={[
                  { value: 'default', label: 'Default' },
                  { value: 'compact', label: 'Compact' },
                ]}
              />
            </div>
          </div>
          <div className="overflow-hidden border-t">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Preview row</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Rules</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="mono">{sample ? <R kind="repo">{sample.id}</R> : '—'}</TableCell>
                  <TableCell>
                    {sample ? (
                      sample.status === 'synced' ? (
                        <StatusBadge kind="synced">
                          <Icon n="check" />
                          Synced
                        </StatusBadge>
                      ) : (
                        <StatusBadge kind="drift">
                          <Icon n="alert" />
                          Drift
                        </StatusBadge>
                      )
                    ) : (
                      <StatusBadge kind="disabled">
                        <Icon n="minus" />
                        No workspaces
                      </StatusBadge>
                    )}
                  </TableCell>
                  <TableCell className="mono">{sample?.rulesVersion ?? '—'}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </Card>
      ) : null}

      {/* Redact (Display) */}
      {part === 'display' ? (
        <Card size="flat" render={<section />} aria-labelledby="h-red">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
            <div className="max-w-xl min-w-0">
              <h2 id="h-red" className="text-[13px] font-medium">
                {v('di_redact')}
              </h2>
              <p className="text-xs text-muted-foreground">{v('di_redact_h')}</p>
              <p className="mt-2 text-xs">
                Live preview: <span className="mono">{sample ? <R kind="repo">{sample.id}</R> : '—'}</span> on{' '}
                <span className="mono">{data.hostname ? <R kind="machine">{data.hostname}</R> : '—'}</span>
              </p>
            </div>
            <StatusSwitch checked={prefs.redact} data-pref="redact" aria-label={v('di_redact')} onCheckedChange={(next) => setPrefs({ redact: next })} />
          </div>
        </Card>
      ) : null}

      {/* Experimental (Display) */}
      {part === 'display' ? <AcpSwitch initial={data.experimentalAcp} /> : null}
      {part === 'display' && data.experimentalAcp ? <AgentLimit initial={data.acpMaxHosts} /> : null}
      {part === 'display' && data.experimentalAcp ? <AutoArchive initial={data.acpAutoArchiveDays} /> : null}

      {/* Telemetry (Privacy) */}
      {part === 'privacy' ? <TelemetrySwitch on={data.telemetry} /> : null}

      {/* Session content (Privacy) */}
      {part === 'privacy' ? (
        <Card size="flat" render={<section />} aria-labelledby="h-content">
          <div className="border-b px-4 py-3">
            <h2 id="h-content" className="text-[15px] font-semibold">
              <L t={{ en: 'Session content', vi: 'Nội dung phiên' }} />
            </h2>
            <p className="max-w-2xl text-xs text-muted-foreground">
              <L
                t={{
                  en: 'ACC records prompts, agent replies, tool input and output, and code changes of each session, per repo. Secrets are redacted before anything is written. Content stays on this machine, is deleted after 30 days, and is never synced to a team server.',
                  vi: 'ACC ghi lại prompt, câu trả lời của agent, đầu vào/đầu ra của tool và thay đổi code của từng phiên, theo từng repo. Secret được che trước khi ghi. Nội dung chỉ nằm trên máy này, tự xoá sau 30 ngày và không bao giờ được đồng bộ lên server của team.',
                }}
              />
            </p>
          </div>
          {data.content.length === 0 ? (
            <p className="px-4 py-3 text-xs text-muted-foreground">
              <L t={S['c.none']!} />
            </p>
          ) : (
            <ul className="divide-y">
              {data.content.map((row) => (
                <ContentRow key={row.workspace} row={row} />
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
            <span className="mono">{data.contentDir}</span>
            <span>·</span>
            <span className="mono rounded-sm border bg-muted px-1.5 py-0.5 text-foreground">acc content purge --workspace &lt;id&gt; --yes</span>
            <CopyButton text="acc content purge --workspace <id> --yes" />
          </div>
        </Card>
      ) : null}

      {/* Session handoff (Privacy) */}
      {part === 'privacy' ? <HandoffSection data={data.handoff} /> : null}

      {/* Paths */}
      {part === 'system' ? (
        <>
          <Card size="flat" render={<section />} aria-labelledby="h-path">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="db" />
                <h2 id="h-path" className="text-[15px] font-semibold">
                  Paths
                </h2>
              </div>
              <Tag>
                <Icon n="lock" className="size-3" />
                Read-only
              </Tag>
            </div>
            <dl className="divide-y text-[13px]">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Database</dt>
                <dd className="mono flex flex-1 items-center gap-2">
                  {data.dbPath}
                  <CopyButton text={data.dbPath} />
                </dd>
                <dd className="text-xs text-muted-foreground">{data.dbInfo ?? 'Not created yet'}</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Registry</dt>
                <dd className="mono flex flex-1 items-center gap-2">
                  {data.registryPath ? (
                    <>
                      <R>{data.registryPath}</R>
                      <CopyButton text={data.registryPath} />
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
                <dd>
                  {data.registryPath ? (
                    <StatusBadge kind="synced">
                      <Icon n="check" />
                      Found
                    </StatusBadge>
                  ) : (
                    <StatusBadge kind="error">
                      <Icon n="x" />
                      Not found
                    </StatusBadge>
                  )}
                </dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Registry contents</dt>
                <dd className="mono flex-1 text-xs">{data.registryContents.length ? data.registryContents.join(' ') : '—'}</dd>
                <dd className="text-xs text-muted-foreground">{data.counts ?? '—'}</dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              To change a path run <span className="mono rounded-sm border bg-muted px-1.5 py-0.5 text-foreground">acc init --registry &lt;path&gt;</span>
              <CopyButton text="acc init --registry <path>" />
            </div>
          </Card>

          {/* MCP */}
          <Card size="flat" render={<section />} aria-labelledby="h-mcp">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="server" />
                <h2 id="h-mcp" className="text-[15px] font-semibold">
                  MCP server
                </h2>
              </div>
              <Link href="/library/mcp" className="text-xs text-primary hover:underline">
                MCP &amp; Hooks
              </Link>
            </div>
            <dl className="divide-y text-[13px]">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">stdio</dt>
                <dd className="flex-1">
                  <StatusBadge kind="synced">
                    <Icon n="check" />
                    Ready
                  </StatusBadge>{' '}
                  <span className="ml-2 text-xs text-muted-foreground">started by each agent as a child process, no port</span>
                </dd>
                <dd className="mono text-xs">acc mcp</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Last call</dt>
                <dd className="flex-1 text-xs">No calls recorded</dd>
                <dd className="text-xs text-muted-foreground">—</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">HTTP port</dt>
                <dd className="flex flex-1 items-center gap-2">
                  <Input className="mono w-24" defaultValue="3738" disabled aria-label="HTTP port" />
                  <Tag>Later</Tag>
                  <span className="text-xs text-muted-foreground">HTTP transport is not part of Phase 1. The port is reserved here for later.</span>
                </dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">Dashboard</dt>
                <dd className="mono flex-1">{data.host}</dd>
                <dd className="text-xs text-muted-foreground">localhost only</dd>
              </div>
            </dl>
          </Card>
        </>
      ) : null}

      {part === 'about' ? (
        <>
          {/* This machine */}
          <Card size="flat" render={<section />} aria-labelledby="h-mach">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="laptop" />
                <h2 id="h-mach" className="text-[15px] font-semibold">
                  This machine
                </h2>
              </div>
              <Tag>
                <Icon n="lock" className="size-3" />
                Detected at acc init, read-only
              </Tag>
            </div>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-2 px-4 py-3 text-[13px]">
              <dt className="text-muted-foreground">Hostname</dt>
              <dd className="mono">{machine ? <R kind="machine">{machine.hostname}</R> : '—'}</dd>
              <dt className="text-muted-foreground">Operating system</dt>
              <dd>{machine?.os ?? '—'}</dd>
              <dt className="text-muted-foreground">Machine id</dt>
              <dd className="mono">{machine ? <R kind="machine">{machine.machineId}</R> : '—'}</dd>
              <dt className="text-muted-foreground">Node</dt>
              <dd className="mono">{machine?.node ?? '—'}</dd>
              <dt className="text-muted-foreground">Detected on</dt>
              <dd>
                {machine?.detectedOn ?? '—'} (<span className="mono">acc init</span>)
              </dd>
            </dl>
            <p className="border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              There is no manual machine setup. Other machines appear on the{' '}
              <Link href="/settings/machines" className="text-primary hover:underline">
                Machines page
              </Link>{' '}
              after they run <span className="mono">acc init</span>.
            </p>
          </Card>

          {/* About */}
          <Card size="flat" render={<section />} aria-labelledby="h-about">
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <Icon n="info" />
              <h2 id="h-about" className="text-[15px] font-semibold">
                About
              </h2>
            </div>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-2 px-4 py-3 text-[13px]">
              <dt className="text-muted-foreground">acc CLI / web</dt>
              <dd className="mono">{data.version}</dd>
              <dt className="text-muted-foreground">Rule set</dt>
              <dd className="mono">
                {data.rulesVersion ? `rules@${data.rulesVersion}` : '—'}{' '}
                <Link href="/library/versions" className="ml-2 font-sans text-xs text-primary hover:underline">
                  Versions
                </Link>
              </dd>
              <dt className="text-muted-foreground">Spec</dt>
              <dd className="mono">{data.spec ?? '—'}</dd>
              <dt className="text-muted-foreground">Keyboard</dt>
              <dd>
                <span className="kbd">⌘K</span> palette · <span className="kbd">g</span> <span className="kbd">o</span> overview ·{' '}
                <span className="kbd">?</span> shortcuts
              </dd>
            </dl>
          </Card>
        </>
      ) : null}
    </div>
  );
}
