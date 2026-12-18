import { describe, expect, it } from 'vitest';
import { LIBRARY_NAV, NAV, SETTINGS_NAV, TABS, routeMeta, sessionTabs } from './nav';
import { activeTab } from './PageTabs';
import { isSubItemActive } from './Subnav';
const lit = (groups: typeof LIBRARY_NAV, rest: string) =>
  groups
    .flatMap((g) => g.items)
    .filter((item) => isSubItemActive(rest, item.slug))
    .map((item) => item.slug);
describe('isSubItemActive', () => {
  it('matches the item and its sub-pages', () => {
    expect(isSubItemActive('rules', 'rules')).toBe(true);
    expect(isSubItemActive('rules/some-rule', 'rules')).toBe(true);
    expect(isSubItemActive('skills', 'rules')).toBe(false);
  });
  it('keeps Spec Kit lit on a spec page', () => {
    expect(isSubItemActive('speckit/specs/demo/001-login', 'speckit/preset')).toBe(true);
    expect(lit(LIBRARY_NAV, 'speckit/specs/demo/001-login')).toEqual(['speckit/preset']);
  });
  it('agrees with the breadcrumb, which also says Spec Kit', () => {
    const meta = routeMeta('/library/speckit/specs/demo/001-login');
    expect(meta.trail.at(-1)?.[0]).toBe('lib_speckit');
  });
  it('lights the item a tab page belongs to', () => {
    expect(lit(LIBRARY_NAV, 'hooks')).toEqual(['mcp']);
    expect(lit(LIBRARY_NAV, 'speckit/extensions')).toEqual(['speckit/preset']);
    expect(lit(LIBRARY_NAV, 'speckit/defaults')).toEqual(['speckit/preset']);
    expect(lit(LIBRARY_NAV, 'versions')).toEqual(['installed']);
    expect(lit(LIBRARY_NAV, 'trash')).toEqual(['installed']);
    expect(lit(SETTINGS_NAV, 'about')).toEqual(['system']);
    expect(lit(SETTINGS_NAV, 'onboarding')).toEqual(['health']);
  });
});
describe('isSubItemActive in the docs', () => {
  const docs = ['', 'mcp', 'hooks', 'settings'];
  const litDocs = (rest: string) => docs.filter((slug) => isSubItemActive(rest, slug, {}));
  it('lights only the open page, even when its slug is a Library tab', () => {
    expect(litDocs('hooks')).toEqual(['hooks']);
    expect(litDocs('mcp')).toEqual(['mcp']);
  });
  it('lights the index only on /docs', () => {
    expect(litDocs('')).toEqual(['']);
  });
  it('still maps the Library hooks tab to MCP', () => {
    expect(isSubItemActive('hooks', 'mcp')).toBe(true);
  });
});
describe('menu', () => {
  it('has seven sidebar items, without Docs and Agents', () => {
    expect(NAV.map((item) => item.id)).toEqual(['overview', 'sessions', 'workspaces', 'memory', 'library', 'insights', 'settings']);
  });
  it('names tab pages in the breadcrumb', () => {
    expect(routeMeta('/library/hooks').title).toBe('lib_hooks');
    expect(routeMeta('/settings/about').title).toBe('set_about');
    expect(routeMeta('/settings/onboarding').title).toBe('set_onboarding');
    expect(routeMeta('/memory/settings')).toMatchObject({ parent: 'memory', title: 'tab_settings' });
    expect(routeMeta('/insights/budget')).toMatchObject({ parent: 'insights', title: 'tab_budget' });
    expect(routeMeta('/console')).toMatchObject({ parent: 'sessions', title: 'tab_live_chat' });
    expect(routeMeta('/threads').parent).toBe('sessions');
  });
  it('shows Live chat only with ACP on', () => {
    expect(sessionTabs(false).map((tab) => tab.href)).toEqual(['/sessions', '/threads']);
    expect(sessionTabs(true).map((tab) => tab.href)).toEqual(['/sessions', '/threads', '/console']);
  });
});
describe('activeTab', () => {
  it('picks the tab the path is on', () => {
    expect(activeTab(TABS.insights, '/insights')).toBe('/insights');
    expect(activeTab(TABS.insights, '/insights/budget')).toBe('/insights/budget');
    expect(activeTab(TABS.packages, '/library/trash')).toBe('/library/trash');
    expect(activeTab(TABS.mcp, '/library/rules')).toBe('');
  });
});
