import { forwardRef, type AnchorHTMLAttributes } from 'react';
import { Link } from '@tanstack/react-router';

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string };

/**
 * In-app link for a path given as text (`/workspaces/a?tab=drift#x`), such as the links the Overview builds or the
 * ones in a server payload. The router matches the path at runtime: a migrated page opens, and a path this app has
 * no route for yet falls to the catch-all route, which shows the "coming soon" page. Pages with typed search
 * parameters use `<Link>` directly instead.
 */
export const AppLink = forwardRef<HTMLAnchorElement, Props>(function AppLink({ href, ...rest }, ref) {
  const url = new URL(href, 'http://app.local');
  const search = Object.fromEntries(url.searchParams);
  const hash = url.hash.replace(/^#/, '') || undefined;
  // The path is data, so it cannot be one of the typed route literals; the router resolves it when it renders.
  return <Link ref={ref} to={url.pathname as '/'} search={search as never} hash={hash} {...rest} />;
});
