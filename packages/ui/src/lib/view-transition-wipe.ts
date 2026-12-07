/**
 * A clip-path wipe through the View Transitions API, shared by every toggler that swaps what the whole page shows.
 * The page keeps its old look until `update` has finished, then the new look is revealed from one side to the other.
 * Without View Transitions, or when the user prefers reduced motion, `update` just runs and the swap is instant.
 */
export type WipeDirection = 'ltr' | 'rtl' | 'ttb' | 'btt';

export const WIPE_DURATION = 700;
export const WIPE_EASING = 'ease-in-out';
export const WIPE_TYPE = 'acc-wipe';

/**
 * Every rule is scoped to this wipe's own transition type, so page transitions and other view transitions on the same
 * document keep their default animations. The root snapshot is a single flat image whose clip-path the wipe animates,
 * and the new snapshot gets the page background: without it the page shows through and old and new text overlap.
 */
const ACTIVE = `:root:active-view-transition-type(${WIPE_TYPE})`;
export const WIPE_STYLE = `${ACTIVE}::view-transition-old(root), ${ACTIVE}::view-transition-new(root){animation:none;mix-blend-mode:normal;}${ACTIVE}::view-transition-new(root){background:var(--background);}${ACTIVE} body, ${ACTIVE} body *{view-transition-name:none !important;}`;

export function wipeKeyframes(direction: WipeDirection): [string, string] {
  switch (direction) {
    case 'rtl':
      return ['inset(0 0 0 100%)', 'inset(0 0 0 0)'];
    case 'ttb':
      return ['inset(0 0 100% 0)', 'inset(0 0 0 0)'];
    case 'btt':
      return ['inset(100% 0 0 0)', 'inset(0 0 0 0)'];
    default:
      return ['inset(0 100% 0 0)', 'inset(0 0 0 0)'];
  }
}

export type WipeOptions = {
  direction?: WipeDirection;
  /** Duration of the wipe in ms (already scaled by the motion tempo). */
  duration?: number;
  /** True when the user prefers reduced motion: the swap is instant. */
  reduce?: boolean;
};

function start(update: () => Promise<void>): ViewTransition {
  try {
    return document.startViewTransition({ update, types: [WIPE_TYPE] });
  } catch {
    // Browsers that know startViewTransition but not the `types` option.
    return document.startViewTransition(update);
  }
}

type StartArg = Parameters<Document['startViewTransition']>[0];

/**
 * While the wipe captures the new page, a second startViewTransition (React starts one when a router refresh commits
 * inside <ViewTransition> boundaries) would skip the wipe and show its own cross-fade with old and new text on top of
 * each other. During `update` such a call joins the wipe instead: its update runs at once, inside the wipe's capture,
 * and it gets a transition whose `ready` and `finished` resolve once its update has run. React flushes its passive
 * effects after `ready`, so it must settle; WIPE_STYLE removes every view-transition-name, so React finds no
 * pseudo-elements of its own to animate.
 */
function joinNested(): () => void {
  const original = document.startViewTransition;
  const join = (arg?: StartArg): ViewTransition => {
    const callback = typeof arg === 'function' ? arg : arg?.update;
    const updateCallbackDone = Promise.resolve().then(() => callback?.());
    const ready = updateCallbackDone.then(() => undefined);
    const finished = updateCallbackDone.then(() => undefined);
    return { updateCallbackDone, ready, finished, skipTransition: () => undefined, types: new Set<string>() } as unknown as ViewTransition;
  };
  document.startViewTransition = join as Document['startViewTransition'];
  return () => {
    document.startViewTransition = original;
  };
}

/**
 * Runs `update` inside a wipe and resolves when the wipe has ended. `update` may be async: the new look is captured
 * only after it settles, so the wipe covers the change and never shows the old text after it.
 */
export async function wipeTransition(update: () => void | Promise<void>, options: WipeOptions = {}): Promise<void> {
  const { direction = 'ltr', duration = WIPE_DURATION, reduce = false } = options;
  if (reduce || typeof document === 'undefined' || typeof document.startViewTransition !== 'function') {
    await update();
    return;
  }
  const transition = start(async () => {
    const restore = joinNested();
    try {
      await update();
    } finally {
      restore();
    }
  });
  try {
    await transition.ready;
    const [from, to] = wipeKeyframes(direction);
    await document.documentElement.animate({ clipPath: [from, to] }, { duration, easing: WIPE_EASING, pseudoElement: '::view-transition-new(root)' }).finished;
  } catch {
    // The transition was skipped (for example the tab is hidden): the update still ran.
  }
  await transition.updateCallbackDone.catch(() => undefined);
}
