'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { PageTransition } from '@/components/animate-ui/components/page-transition';
import { TooltipProvider } from '@/components/ui/tooltip';
import { copy, type Locale } from '@/lib/i18n';

const groups = [
  { key: 'overview', href: '/' },
  { key: 'workspaces', href: '/workspaces' },
  { key: 'machines', href: '/machines' },
  { key: 'activity', href: '/activity' },
  { key: 'registry', href: '/registry' },
  { key: 'integrations', href: '/integrations' },
  { key: 'system', href: '/system' },
] as const;

function readLocale(): Locale {
  if (typeof document === 'undefined') return 'en';
  return document.documentElement.lang === 'vi' ? 'vi' : 'en';
}

export function Shell({ children, palette }: { children: React.ReactNode; palette: React.ReactNode }) {
  const [locale, setLocale] = useState<Locale>(readLocale);
  const [theme, setTheme] = useState(() => (typeof window === 'undefined' ? 'system' : (localStorage.getItem('acc-theme') ?? 'system')));
  const [redact, setRedact] = useState(() => (typeof window === 'undefined' ? false : localStorage.getItem('acc-redact') === '1'));
  const text = copy[locale];

  function applyTheme(next: string) {
    setTheme(next);
    localStorage.setItem('acc-theme', next);
    const dark = next === 'dark' || (next === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  }

  function applyLocale(next: Locale) {
    setLocale(next);
    localStorage.setItem('acc-lang', next);
    document.documentElement.lang = next;
  }

  function applyRedact(next: boolean) {
    setRedact(next);
    localStorage.setItem('acc-redact', next ? '1' : '0');
    document.documentElement.classList.toggle('redact', next);
  }

  return (
    <TooltipProvider delay={150}>
      <div className="flex min-h-svh bg-background text-foreground">
        <aside className="flex w-[232px] shrink-0 flex-col gap-1 border-r bg-sidebar p-3 text-sidebar-foreground">
          <p className="px-2 py-2 text-sm font-semibold text-foreground">ACC</p>
          <Suspense fallback={<NavLinksFallback text={text} />}>
            <NavLinks text={text} />
          </Suspense>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-[52px] items-center gap-2 border-b px-4">
            {palette}
            <label className="ml-auto flex items-center gap-1 text-xs">
              {text.theme}
              <select value={theme} onChange={(event) => applyTheme(event.target.value)} className="h-8 rounded-md border bg-card px-1" aria-label={text.theme}>
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <div className="flex overflow-hidden rounded-md border text-xs">
              <button type="button" className={`px-2 py-1 ${locale === 'en' ? 'bg-primary text-primary-foreground' : ''}`} onClick={() => applyLocale('en')}>
                EN
              </button>
              <button type="button" className={`px-2 py-1 ${locale === 'vi' ? 'bg-primary text-primary-foreground' : ''}`} onClick={() => applyLocale('vi')}>
                VI
              </button>
            </div>
            <button
              type="button"
              aria-pressed={redact}
              onClick={() => applyRedact(!redact)}
              className={`rounded-md border px-2 py-1 text-xs ${redact ? 'bg-accent' : ''}`}
            >
              {text.redact}
            </button>
          </header>
          <Suspense fallback={<div className="min-h-0 flex-1">{children}</div>}>
            <PageTransitionFrame>{children}</PageTransitionFrame>
          </Suspense>
        </div>
      </div>
    </TooltipProvider>
  );
}

function NavLinksFallback({ text }: { text: (typeof copy)[Locale] }) {
  return (
    <>
      {groups.map((item) => (
        <Link key={item.href} href={item.href} className="relative rounded-md px-2 py-1.5 text-sm">
          <span className="relative">{text[item.key]}</span>
        </Link>
      ))}
    </>
  );
}

function NavLinks({ text }: { text: (typeof copy)[Locale] }) {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  return (
    <>
      {groups.map((item) => {
        const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href} className="relative rounded-md px-2 py-1.5 text-sm">
            {active ? (
              <motion.span
                layoutId={reduce ? undefined : 'acc-nav'}
                className="absolute inset-0 rounded-md bg-sidebar-accent"
                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
              />
            ) : null}
            <span className="relative">{text[item.key]}</span>
          </Link>
        );
      })}
    </>
  );
}

function PageTransitionFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = params.get('tab');
  const effect = pathname === '/workspaces' && tab ? 'push' : 'slide';
  return (
    <PageTransition effect={effect} pageKey={`${pathname}?${params.toString()}`} className="min-h-0 flex-1">
      {children}
    </PageTransition>
  );
}
