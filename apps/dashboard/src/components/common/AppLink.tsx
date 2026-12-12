import { forwardRef, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { useRouter } from '@tanstack/react-router';

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string;
  /**
   * next/link's view transition types (`nav-back`), accepted so links ported from apps/web keep their props. The shell
   * uses the `fade` page effect, which looks the same in both directions, so the type is not needed for it.
   */
  transitionTypes?: string[];
  /** next/link's prefetch switch. Every link here preloads its route on hover instead. */
  prefetch?: boolean | null;
  /** next/link's scroll switch: false keeps the scroll position. */
  scroll?: boolean;
};

/** The path, query and hash of `href`, relative to the page as an <a href> is (`?range=0` keeps the current path). */
function resolve(href: string): string {
  const url = new URL(href, window.location.href);
  return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : url.href;
}

/**
 * In-app link for a path given as text (`/workspaces/a?tab=drift#x`): the TanStack Router equivalent of next/link for
 * the components ported from apps/web and for links in a server payload. It renders a plain anchor (no active class
 * or aria-current of its own, as next/link), navigates in the app on a plain click, and preloads the route on hover.
 * A path this app has no route for yet falls to the catch-all route, which shows the "coming soon" page.
 */
export const AppLink = forwardRef<HTMLAnchorElement, Props>(function AppLink({ href, scroll, onClick, onMouseEnter, onFocus, target, ...props }, ref) {
  const router = useRouter();
  const rest: Omit<Props, 'href' | 'scroll' | 'onClick' | 'onMouseEnter' | 'onFocus' | 'target'> = { ...props };
  delete rest.transitionTypes;
  delete rest.prefetch;
  const to = resolve(href);
  const external = /^[a-z]+:/i.test(to) || href.startsWith('#');
  const preload = () => {
    // The route's code and loader data; the path is data, so it cannot be one of the typed route literals.
    if (!external) router.preloadRoute({ to: new URL(to, window.location.origin).pathname as '/' }).catch(() => undefined);
  };
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (external || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (target && target !== '_self') return;
    event.preventDefault();
    void router.navigate({ href: to, resetScroll: scroll !== false });
  };
  return (
    <a
      ref={ref}
      href={to}
      target={target}
      {...rest}
      onClick={click}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        preload();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        preload();
      }}
    />
  );
});
