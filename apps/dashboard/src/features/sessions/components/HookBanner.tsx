import type { HookHealthRow } from '@acc/server-client/browser';
import { Icon } from '@/components/common/Icon';
import { Html } from '@/components/common/Html';
import { R } from '@/components/common/Redact';
import { Tip } from '@/components/common/Tip';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { toolInfo } from '@/lib/agents';

/** Banner over the list when a tool's hooks are installed but never fired. */
export function HookBanner({ bad }: { bad: HookHealthRow[] }) {
  const { t, rich } = useI18n();
  const first = bad[0];
  if (!first) return null;
  return (
    <div
      className="flex items-start gap-3 rounded-lg border px-4 py-3"
      style={{ borderColor: 'color-mix(in oklab,var(--drift) 40%,transparent)', background: 'color-mix(in oklab,var(--drift) 10%,transparent)' }}
      role="status"
    >
      <Icon n="alert" className="mt-0.5 text-drift" />
      <div className="min-w-0 flex-1 text-[13px]">
        <p>
          <b>
            {rich('s.s.ban.t', { repo: <R kind="repo">{first.repo}</R> }, { tool: toolInfo(first.tool)[0] })}
            {bad.length > 1 ? t('s.s.ban.more', { n: bad.length - 1 }) : ''}
          </b>
          <Tip k="hook_health" />
        </p>
        {first.tool === 'codex' ? (
          <Html k="s.s.ban.d" as="p" className="text-muted-foreground" />
        ) : (
          <p className="text-muted-foreground">{t('s.s.ban.d2', { tool: toolInfo(first.tool)[0] })}</p>
        )}
      </div>
      <Button variant="secondary" size="compact" className="shrink-0" render={<a href="#health" />} nativeButton={false}>
        <Html k="s.s.ban.a" />
      </Button>
    </div>
  );
}
