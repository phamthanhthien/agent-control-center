import { AppLink } from '@/components/common/AppLink';
import { CodeCopy } from '@/components/common/CodeCopy';
import { Html } from '@/components/common/Html';
import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LEGACY_WEB_URL } from '@/configs/app-config';
import type { SessionsState } from '../lib/sessions-state';

/** No hooks installed, or hooks installed and no session yet (silent when a tool's hooks never fired). */
export function SessionsEmpty({ state }: { state: Exclude<SessionsState, 'data'> }) {
  if (state === 'nohooks')
    return (
      <Card size="flat" render={<section aria-labelledby="h-nohooks" />} className="px-6 py-10 text-center">
        <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
          <Icon n="plug" />
        </span>
        <h2 id="h-nohooks" className="mt-3 text-[15px] font-semibold">
          <Html k="s.s.nh.t" />
        </h2>
        <Html k="s.s.nh.d" as="p" className="mx-auto mt-1 max-w-lg text-[13px] text-muted-foreground" />
        <CodeCopy cmd="acc hooks install --all" className="mx-auto mt-4 max-w-md py-2 text-left" />
        <div className="mt-4 flex justify-center gap-2">
          {/* Installing writes files; it runs in the legacy dashboard until the server has write routes. */}
          <Button render={<a href={`${LEGACY_WEB_URL}/sessions`} title="acc hooks install --all" />} nativeButton={false}>
            <Icon n="plug" />
            <Html k="s.s.nh.b" />
          </Button>
          <Button variant="secondary" render={<AppLink href="/library/hooks" />} nativeButton={false}>
            <Html k="s.s.nh.l" />
          </Button>
        </div>
      </Card>
    );
  const silent = state === 'silent';
  return (
    <Card size="flat" render={<section aria-labelledby="h-noev" />} className="px-6 py-10 text-center">
      <span
        className={`mx-auto grid size-10 place-items-center rounded-full ${silent ? 'text-drift' : 'bg-primary/15 text-primary'}`}
        style={silent ? { background: 'color-mix(in oklab,var(--drift) 14%,transparent)' } : undefined}
      >
        <Icon n="messages" />
      </span>
      <h2 id="h-noev" className="mt-3 text-[15px] font-semibold">
        <Html k={silent ? 's.s.v.silent' : 's.s.ne.t'} />
      </h2>
      <Html k={silent ? 's.s.ban.d' : 's.s.ne.d'} as="p" className="mx-auto mt-1 max-w-lg text-[13px] text-muted-foreground" />
      <CodeCopy cmd="acc hooks status" className="mx-auto mt-4 max-w-md py-2 text-left" />
    </Card>
  );
}
