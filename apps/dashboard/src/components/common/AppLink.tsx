import { forwardRef, type AnchorHTMLAttributes } from 'react';
import { Link } from '@tanstack/react-router';
import { memorySearchSchema } from '@/features/memory/lib/memory-search';

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string };

/** Pages with a route of their own and no parameters. */
const STATIC_ROUTES = [
  '/library/rules',
  '/library/skills',
  '/library/prompts',
  '/library/agents',
  '/library/tools',
  '/library/mcp',
  '/memory/settings',
] as const;

/**
 * In-app link for a path given as text (`/workspaces/a?tab=drift#x`), such as the links the Overview builds. Paths
 * this app has no route for yet go through the catch-all route, which shows the "coming soon" page.
 */
export const AppLink = forwardRef<HTMLAnchorElement, Props>(function AppLink({ href, ...rest }, ref) {
  const url = new URL(href, 'http://app.local');
  const search = Object.fromEntries(url.searchParams);
  const hash = url.hash.replace(/^#/, '') || undefined;
  const path = url.pathname;
  if (path === '/') return <Link ref={ref} to="/" hash={hash} {...rest} />;
  if (path === '/sessions') return <Link ref={ref} to="/sessions" hash={hash} {...rest} />;
  if (path === '/memory') return <Link ref={ref} to="/memory" search={memorySearchSchema.parse(search)} hash={hash} {...rest} />;
  const fixed = STATIC_ROUTES.find((route) => route === path);
  if (fixed) return <Link ref={ref} to={fixed} hash={hash} {...rest} />;
  const part = (prefix: string): string | null =>
    path.startsWith(prefix) && path.length > prefix.length && !path.slice(prefix.length).includes('/') ? decodeURIComponent(path.slice(prefix.length)) : null;
  const rule = part('/library/rules/');
  if (rule) return <Link ref={ref} to="/library/rules/$id" params={{ id: rule }} hash={hash} {...rest} />;
  const skill = part('/library/skills/');
  if (skill) return <Link ref={ref} to="/library/skills/$id" params={{ id: skill }} hash={hash} {...rest} />;
  const memory = part('/memory/');
  if (memory && memory !== 'repos' && memory !== 'sessions') return <Link ref={ref} to="/memory/$id" params={{ id: memory }} hash={hash} {...rest} />;
  const repo = part('/memory/repos/');
  if (repo) return <Link ref={ref} to="/memory/repos/$id" params={{ id: repo }} hash={hash} {...rest} />;
  const session = part('/memory/sessions/');
  if (session) return <Link ref={ref} to="/memory/sessions/$id" params={{ id: session }} hash={hash} {...rest} />;
  return <Link ref={ref} to="/$" params={{ _splat: decodeURIComponent(path.slice(1)) }} search={search} hash={hash} {...rest} />;
});
