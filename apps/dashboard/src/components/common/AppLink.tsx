import { forwardRef, type AnchorHTMLAttributes } from 'react';
import { Link } from '@tanstack/react-router';

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string };

/**
 * In-app link for a path given as text (`/workspaces/a?tab=drift#x`), such as the links the Overview builds. Paths
 * this app has no route for yet go through the catch-all route, which shows the "coming soon" page.
 */
export const AppLink = forwardRef<HTMLAnchorElement, Props>(function AppLink({ href, ...rest }, ref) {
  const url = new URL(href, 'http://app.local');
  const search = Object.fromEntries(url.searchParams);
  const hash = url.hash.replace(/^#/, '') || undefined;
  if (url.pathname === '/') return <Link ref={ref} to="/" hash={hash} {...rest} />;
  if (url.pathname === '/sessions') return <Link ref={ref} to="/sessions" hash={hash} {...rest} />;
  if (url.pathname === '/console') return <Link ref={ref} to="/console" search={search} hash={hash} {...rest} />;
  return <Link ref={ref} to="/$" params={{ _splat: decodeURIComponent(url.pathname.slice(1)) }} search={search} hash={hash} {...rest} />;
});
