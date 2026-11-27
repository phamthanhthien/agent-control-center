'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@acc/ui/components/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@acc/ui/components/tooltip';
import { Icon, type IconName } from '@/components/acc/icon';
import { usePrefs } from '@/lib/prefs';
import { useS } from './sessions-common';

/** Pixels from the bottom that still count as "at the bottom". */
const BOTTOM_SLACK = 16;

function ToolButton({
  icon,
  label,
  tip,
  pressed,
  disabled,
  onClick,
}: {
  icon: IconName;
  label: string;
  tip: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      {/* The span keeps the tooltip working on a disabled button. */}
      <TooltipTrigger render={<span className="inline-flex" />}>
        <button type="button" className="btn" data-pref aria-pressed={pressed} disabled={disabled} onClick={onClick}>
          <Icon n={icon} />
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * One timeline panel with its toolbar. The inline page and the full-screen dialog each render one; they share the
 * Follow and Auto-scroll preferences, so both always show the same state.
 */
function Panel({
  total,
  ended,
  fullscreen,
  onToggleFull,
  children,
}: {
  total: number;
  ended: boolean;
  fullscreen: boolean;
  onToggleFull: () => void;
  children: React.ReactNode;
}) {
  const s = useS();
  const [prefs, setPrefs] = usePrefs();
  const live = !ended;
  const follow = live && prefs.tlFollow;
  const auto = live && prefs.tlAuto;
  const ref = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  // Number of events when the reader left the bottom. New events are `total - leftAt`.
  const [leftAt, setLeftAt] = useState(total);
  const seen = useRef(total);

  const toBottom = useCallback((smooth: boolean) => {
    const el = ref.current;
    if (!el) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !calm ? 'smooth' : 'auto' });
  }, []);

  // Turning Follow on (and opening a panel with it on) jumps to the newest line.
  useLayoutEffect(() => {
    if (follow) toBottom(false);
  }, [follow, toBottom]);

  // New events from a live update: Follow keeps the view pinned, Auto-scroll goes down once.
  useLayoutEffect(() => {
    if (total > seen.current) {
      if (follow) toBottom(false);
      else if (auto) toBottom(true);
    }
    seen.current = total;
  }, [total, follow, auto, toBottom]);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK;
    if (bottom !== atBottom) {
      setAtBottom(bottom);
      if (!bottom) setLeftAt(total);
    }
    // Scrolling up by hand ends Follow.
    if (!bottom && follow) setPrefs({ tlFollow: false });
  };

  const fresh = atBottom ? 0 : Math.max(0, total - leftAt);
  const off = s('tl.off.t');
  return (
    <div className={fullscreen ? 'flex h-full min-h-0 flex-col gap-2' : 'space-y-2'}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{s('tl.title')}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2" role="toolbar" aria-label={s('d.tl')}>
          <ToolButton
            icon="download"
            label={s('tl.follow')}
            tip={live ? s('tl.follow.t') : off}
            pressed={follow}
            disabled={!live}
            onClick={() => setPrefs({ tlFollow: !prefs.tlFollow })}
          />
          <ToolButton
            icon="chevd"
            label={s('tl.auto')}
            tip={live ? s('tl.auto.t') : off}
            pressed={auto}
            disabled={!live}
            onClick={() => setPrefs({ tlAuto: !prefs.tlAuto })}
          />
          <ToolButton
            icon={fullscreen ? 'xs' : 'ext'}
            label={s(fullscreen ? 'tl.exit' : 'tl.full')}
            tip={s(fullscreen ? 'tl.exit.t' : 'tl.full.t')}
            onClick={onToggleFull}
          />
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={ref}
          onScroll={onScroll}
          tabIndex={0}
          aria-label={s('tl.title')}
          className={`scrollbar-thin space-y-3 overflow-y-auto rounded-md border p-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${fullscreen ? 'h-full' : 'max-h-[60vh] min-h-48'}`}
        >
          {children}
        </div>
        {fresh > 0 ? (
          <button type="button" className="btn btn-p absolute bottom-3 left-1/2 -translate-x-1/2 shadow-md" onClick={() => toBottom(true)}>
            <Icon n="chevd" />
            {s('tl.jump', { n: fresh })}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The turn list in a fixed-height scroll panel (oldest at the top, newest at the bottom) with Follow, Auto-scroll and
 * Full screen controls. `total` is the number of events; it grows as live updates arrive.
 */
export function TimelineViewer({ total, ended, children }: { total: number; ended: boolean; children: React.ReactNode }) {
  const s = useS();
  const [full, setFull] = useState(false);
  return (
    <>
      <Panel total={total} ended={ended} fullscreen={false} onToggleFull={() => setFull(true)}>
        {children}
      </Panel>
      <Dialog open={full} onOpenChange={setFull}>
        <DialogContent showCloseButton={false} className="h-[92vh] w-[min(96vw,1400px)] max-w-none grid-rows-[1fr] gap-0 p-4 sm:max-w-none">
          <DialogTitle className="sr-only">{s('d.tl')}</DialogTitle>
          <Panel total={total} ended={ended} fullscreen onToggleFull={() => setFull(false)}>
            {children}
          </Panel>
        </DialogContent>
      </Dialog>
    </>
  );
}
