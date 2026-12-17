import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GLOBAL_WORKSPACE } from '@/lib/global-workspace';
import { R } from './redact';

const prefs = vi.hoisted(() => ({ redact: false, locale: 'en' as 'en' | 'vi' }));
vi.mock('@/lib/prefs', () => ({ usePrefs: () => [prefs], useLocale: () => prefs.locale }));

// R is called inside a component of the test, so its hooks run while React renders it.
const Probe = ({ text, kind }: { text: string; kind?: 'repo' | 'machine' }) => R({ children: text, ...(kind ? { kind } : {}) });
const html = (text: string, kind?: 'repo' | 'machine') => renderToStaticMarkup(createElement(Probe, { text, ...(kind ? { kind } : {}) }));

describe('R', () => {
  it('names a Global session "Global" in the reader language, redacted or not', () => {
    prefs.redact = false;
    prefs.locale = 'en';
    expect(html(GLOBAL_WORKSPACE, 'repo')).toBe('Global');
    prefs.locale = 'vi';
    expect(html(GLOBAL_WORKSPACE, 'repo')).toBe('Toàn cục');
    prefs.redact = true;
    expect(html(GLOBAL_WORKSPACE, 'repo')).toBe('Toàn cục');
  });

  it('still shows and masks a registered repository', () => {
    prefs.redact = false;
    expect(html('shop', 'repo')).toBe('shop');
    prefs.redact = true;
    expect(html('shop', 'repo')).not.toContain('shop');
  });
});
