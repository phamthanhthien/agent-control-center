/* ACC mockups v4: compact shell (5-item sidebar, slim top bar, sub-nav, pending-change bar).
   Load in <head> before the Tailwind browser script. Reuses ../../tokens.css and ../shell.css. */
(function () {
  var root = document.documentElement;
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem('acc-' + k); return v === null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('acc-' + k, v); } catch (e) {} }
  };
  var mq = matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    var t = LS.get('theme', 'system');
    root.classList.toggle('dark', t === 'dark' || (t === 'system' && mq.matches));
  }
  applyTheme();
  mq.addEventListener('change', function () { if (LS.get('theme', 'system') === 'system') applyTheme(); });

  // Shared head: Tailwind theme mapping + component classes. Written before the Tailwind CDN script runs.
  document.write(
    '<style type="text/tailwindcss">' +
    '@custom-variant dark (&:is(.dark *));' +
    '@theme inline {' +
    '--color-background: var(--background); --color-foreground: var(--foreground);' +
    '--color-card: var(--card); --color-card-foreground: var(--card-foreground);' +
    '--color-popover: var(--popover); --color-popover-foreground: var(--popover-foreground);' +
    '--color-primary: var(--primary); --color-primary-foreground: var(--primary-foreground);' +
    '--color-secondary: var(--secondary); --color-secondary-foreground: var(--secondary-foreground);' +
    '--color-muted: var(--muted); --color-muted-foreground: var(--muted-foreground);' +
    '--color-accent: var(--accent); --color-accent-foreground: var(--accent-foreground);' +
    '--color-border: var(--border); --color-input: var(--input); --color-ring: var(--ring);' +
    '--color-synced: var(--synced); --color-drift: var(--drift); --color-error: var(--error); --color-disabled: var(--disabled); --color-running: var(--running);' +
    '--color-sidebar: var(--sidebar); --color-sidebar-foreground: var(--sidebar-foreground); --color-sidebar-accent: var(--sidebar-accent); --color-sidebar-accent-foreground: var(--sidebar-accent-foreground); --color-sidebar-border: var(--sidebar-border);' +
    '--radius-sm: calc(var(--radius) - 4px); --radius-md: calc(var(--radius) - 2px); --radius-lg: var(--radius); --radius-xl: calc(var(--radius) + 4px);' +
    '--font-sans: var(--font-sans); --font-mono: var(--font-mono);' +
    '}' +
    '@layer base { * { @apply border-border; } body { @apply bg-background text-foreground font-sans antialiased; } code, pre, .mono { font-family: var(--font-mono); } }' +
    '@layer components {' +
    '.i { width: 1rem; height: 1rem; flex: none; }' +
    '.card { @apply rounded-lg border bg-card text-card-foreground; }' +
    '.btn { @apply inline-flex h-8 flex-none items-center whitespace-nowrap gap-1.5 rounded-md border bg-secondary px-3 text-[13px] font-medium text-secondary-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring; }' +
    '.btn-p { @apply border-transparent bg-primary text-primary-foreground hover:bg-primary/90; }' +
    '.btn-g { @apply border-transparent bg-transparent hover:bg-accent; }' +
    '.inp { @apply h-8 rounded-md border border-input bg-transparent px-3 text-[13px] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring; }' +
    '.chip { @apply inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium; color: var(--c); background: color-mix(in oklab, var(--c) 12%, transparent); border-color: color-mix(in oklab, var(--c) 30%, transparent); }' +
    '.st-synced { --c: var(--synced); } .st-drift { --c: var(--drift); } .st-error { --c: var(--error); } .st-disabled { --c: var(--disabled); } .st-running { --c: var(--running); } .st-primary { --c: var(--primary); }' +
    '.tag { @apply inline-flex items-center gap-1 whitespace-nowrap rounded-sm border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground; }' +
    '.kbd { @apply rounded-sm border bg-muted px-1 font-mono text-[11px] text-muted-foreground; }' +
    '.th { @apply h-8 bg-muted px-3 text-left text-xs font-medium text-muted-foreground; }' +
    '.td { @apply h-10 border-t px-3 text-[13px]; }' +
    '.navi { @apply flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] text-sidebar-foreground/80 hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring; }' +
    '.navi[aria-current=page] { @apply bg-sidebar-accent font-medium text-sidebar-accent-foreground; }' +
    '.subi { @apply flex h-8 items-center gap-2 rounded-md px-2.5 text-[13px] text-foreground/80 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring; }' +
    '.subi[aria-current=page] { @apply bg-accent font-medium text-accent-foreground; }' +
    '.lbl { @apply text-[11px] font-medium uppercase tracking-wider text-muted-foreground; }' +
    '.tab { @apply inline-flex h-9 items-center gap-1.5 border-b-2 border-transparent px-1 text-[13px] text-muted-foreground hover:text-foreground; }' +
    '.tab[aria-selected=true] { @apply border-primary font-medium text-foreground; }' +
    '.seg { @apply inline-flex rounded-md border bg-muted p-0.5; }' +
    '.seg button { @apply h-6 rounded-sm px-2 text-xs text-muted-foreground; }' +
    '.seg button[aria-pressed=true] { @apply bg-background text-foreground shadow-sm; }' +
    '.seg[aria-disabled=true] { @apply opacity-50; }' +
    '}' +
    '</style>' +
    '<link rel="stylesheet" href="../shell.css"><link rel="stylesheet" href="../../tokens.css">'
  );

  var P = {
    home: '<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>',
    sessions: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checkc: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.3L3 16M3 12a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    chevd: '<path d="m6 9 6 6 6-6"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    plug: '<path d="M12 22v-5M9 8V2M15 8V2M18 8v4a6 6 0 0 1-12 0V8z"/>',
    terminal: '<path d="m4 17 6-5-6-5M12 19h8"/>',
    laptop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    dot: '<circle cx="12" cy="12" r="4" fill="currentColor"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
    sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2"/>',
    tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    bot: '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 4v4M9 13h.01M15 13h.01"/>',
    hook: '<path d="M18 9a6 6 0 1 1-12 0V4"/><path d="M6 4 3 7M6 4l3 3"/>',
    git: '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 8v8M18 10a6 6 0 0 1-6 6H8"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>'
  };
  function ic(n, c) {
    return '<svg class="i ' + (c || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[n] || '') + '</svg>';
  }

  var NAV = [
    ['overview', 'Overview', 'home', 'overview.html', ''],
    ['sessions', 'Sessions', 'sessions', '../sessions.html', ''],
    ['workspaces', 'Workspaces', 'folder', 'workspace.html', '<span class="chip st-drift ml-auto px-1.5">3</span>'],
    ['library', 'Library', 'book', 'library.html', ''],
    ['settings', 'Settings', 'settings', 'settings.html', '']
  ];

  function shell(active, opts) {
    opts = opts || {};
    var crumbs = (opts.crumbs || []).map(function (c) {
      return c[1] ? '<a href="' + c[1] + '" class="hover:text-foreground">' + c[0] + '</a>' : '<span class="text-foreground">' + c[0] + '</span>';
    }).join('<span class="opacity-50">/</span>');
    var side =
      '<aside class="flex w-56 flex-none flex-col border-r bg-sidebar">' +
      '<div class="flex h-14 items-center gap-2 px-4"><span class="grid size-7 place-items-center rounded-md bg-primary text-[13px] font-semibold text-primary-foreground">A</span><span class="text-[14px] font-semibold">Agent Control Center</span></div>' +
      '<nav class="flex-1 space-y-0.5 px-2 pt-2" aria-label="Primary">' +
      NAV.map(function (n) {
        return '<a class="navi" href="' + n[3] + '"' + (n[0] === active ? ' aria-current="page"' : '') + '>' + ic(n[2]) + '<span>' + n[1] + '</span>' + n[4] + '</a>';
      }).join('') +
      '</nav>' +
      '<div class="border-t p-3 text-xs text-muted-foreground">' +
      '<a href="settings.html" class="flex items-center gap-2 rounded-md px-1 py-1 hover:text-foreground"><span class="size-2 rounded-full bg-synced"></span>Local · 127.0.0.1:3737</a>' +
      '</div></aside>';
    var top =
      '<header class="flex h-14 flex-none items-center gap-3 border-b px-6">' +
      '<div class="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">' + crumbs + '</div>' +
      '<button class="mx-auto flex h-8 w-full max-w-md items-center gap-2 rounded-md border bg-muted/40 px-3 text-[13px] text-muted-foreground hover:bg-accent" data-palette>' + ic('search') + '<span class="flex-1 text-left">Search or run a command</span><span class="kbd">⌘K</span></button>' +
      '<a href="settings.html" class="flex h-8 items-center gap-2 rounded-full border px-3 text-xs text-muted-foreground hover:bg-accent" title="Machine and rules version. Theme, language and redact live in Settings → Display.">' +
      '<span class="size-2 rounded-full bg-synced"></span><span class="mono">b445945bfe06</span><span class="opacity-50">·</span><span class="mono">rules@1.3.0</span></a>' +
      '</header>';
    document.body.className = 'h-dvh overflow-hidden';
    var main = document.getElementById('main');
    var wrap = document.createElement('div');
    wrap.className = 'flex h-dvh';
    wrap.innerHTML = side + '<div class="flex min-w-0 flex-1 flex-col">' + top + '<div id="scroll" class="relative min-h-0 flex-1 overflow-y-auto"></div></div>';
    document.body.insertBefore(wrap, main);
    wrap.querySelector('#scroll').appendChild(main);
    document.body.insertAdjacentHTML('beforeend', paletteHtml() + '<div id="pending" class="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center"></div>');
    wirePalette();
  }

  /* Secondary navigation column, like Kiro Crew "Agent Capabilities" and "Settings". */
  function subnav(title, groups, active) {
    return '<nav class="w-56 flex-none border-r px-3 py-6" aria-label="' + title + '">' +
      '<h2 class="px-2.5 pb-4 text-[17px] font-semibold">' + title + '</h2>' +
      groups.map(function (g) {
        return '<div class="pb-4">' + (g[0] ? '<p class="lbl px-2.5 pb-1.5">' + g[0] + '</p>' : '') + '<div class="space-y-0.5">' +
          g[1].map(function (it) {
            return '<a class="subi" href="#' + it[0] + '"' + (it[0] === active ? ' aria-current="page"' : '') + '>' + ic(it[2], 'opacity-70') + '<span class="flex-1">' + it[1] + '</span>' + (it[3] != null ? '<span class="text-xs text-muted-foreground">' + it[3] + '</span>' : '') + '</a>';
          }).join('') + '</div></div>';
      }).join('') + '</nav>';
  }

  /* Pending-change bar: toggles are staged, then applied with one confirm (writes config, then sync). */
  function pending(changes, onApply, onDiscard) {
    var el = document.getElementById('pending');
    if (!changes.length) { el.innerHTML = ''; return; }
    el.innerHTML =
      '<div class="pointer-events-auto flex max-w-3xl items-center gap-4 rounded-xl border bg-popover px-4 py-3 text-popover-foreground shadow-lg">' +
      '<div class="min-w-0"><p class="text-[13px] font-medium">' + changes.length + ' pending change' + (changes.length > 1 ? 's' : '') + '</p>' +
      '<p class="mono truncate text-xs text-muted-foreground" title="CLI equivalent">' + changes.map(function (c) { return c.cli; }).join(' && ') + '</p></div>' +
      '<button class="btn btn-g" data-act="discard">Discard</button><button class="btn btn-p" data-act="apply">' + ic('check') + 'Apply & sync</button></div>';
    el.querySelector('[data-act=discard]').onclick = onDiscard;
    el.querySelector('[data-act=apply]').onclick = function () {
      el.innerHTML = '<div class="pointer-events-auto flex items-center gap-2 rounded-xl border bg-popover px-4 py-3 text-[13px] shadow-lg">' + ic('checkc', 'text-synced') + 'Saved to ~/.acc/acc.db and synced (mockup).</div>';
      onApply();
      setTimeout(function () { el.innerHTML = ''; }, 2200);
    };
  }

  function paletteHtml() {
    var items = [['Go to Overview', 'overview.html'], ['Go to Sessions', '../sessions.html'], ['Go to Workspaces', 'workspace.html'], ['Library › Rules', 'library.html#rules'], ['Library › Skills', 'library.html#skills'], ['Settings › Health', 'settings.html#health'], ['Settings › Display', 'settings.html#display'], ['Sync all workspaces', '#'], ['Check drift', '#']];
    return '<div id="pal" class="fixed inset-0 z-50 hidden bg-black/40 p-4 pt-[15vh]" role="dialog" aria-modal="true" aria-label="Command palette">' +
      '<div class="mx-auto max-w-lg overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg">' +
      '<div class="flex items-center gap-2 border-b px-3">' + ic('search', 'text-muted-foreground') + '<input class="h-11 flex-1 bg-transparent text-sm outline-none" placeholder="Search rules, repos, or run a command…"></div>' +
      '<div class="max-h-72 overflow-y-auto p-1">' + items.map(function (i) { return '<a href="' + i[1] + '" class="flex h-9 items-center rounded-md px-3 text-[13px] hover:bg-accent">' + i[0] + '</a>'; }).join('') + '</div></div></div>';
  }
  function wirePalette() {
    var pal = document.getElementById('pal');
    var open = function () { pal.classList.remove('hidden'); pal.querySelector('input').focus(); };
    document.querySelectorAll('[data-palette]').forEach(function (b) { b.onclick = open; });
    pal.onclick = function (e) { if (e.target === pal) pal.classList.add('hidden'); };
    document.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
      if (e.key === 'Escape') pal.classList.add('hidden');
    });
  }

  function sw(on, attrs) {
    return '<button class="sw" role="switch" aria-checked="' + !!on + '" ' + (attrs || '') + '><span></span></button>';
  }

  /* Example data shared by Library and Workspace pages. Rules come from the 5 repos inventoried on 26/11.
     def = rule default (frontmatter `enabled`), global = override in acc.config.yaml `rules`, repo = workspace override. */
  var REPOS = ['agent-control-center', 'example-repo', 'example-repo', 'example-repo', 'example-repo', 'example-repo'];
  var RULES = [
    { id: 'acc-bootstrap', title: 'ACC bootstrap', cat: 'ACC', act: 'always', def: true, locked: true, from: 'registry/bootstrap' },
    { id: 'line-endings', title: 'Write files with LF', cat: 'ACC', act: 'always', def: true, locked: true, from: 'registry/rules/base' },
    { id: 'code-comments-english', title: 'Code comments in English', cat: 'Shared', act: 'always', def: true, from: 'example-repo' },
    { id: 'docs-english', title: 'Docs and steering in English', cat: 'Shared', act: 'always', def: true, from: 'example-repo', repo: { 'example-repo': false } },
    { id: 'commit-convention', title: 'Conventional Commits, sentence-case subject', cat: 'Shared', act: 'manual', def: true, from: 'example-repo' },
    { id: 'web-infra-architecture', title: 'Folder structure and layer boundaries', cat: 'example-repo', act: 'always', def: false, from: 'example-repo', repo: { 'example-repo': true } },
    { id: 'web-infra-coding-standards', title: 'TypeScript, imports, formatting, tests', cat: 'example-repo', act: 'always', def: false, from: 'example-repo', repo: { 'example-repo': true } },
    { id: 'web-infra-data-fetching', title: 'Apollo vs TanStack Query', cat: 'example-repo', act: 'glob', globs: 'src/services/**, src/libs/query/**', def: false, from: 'example-repo', repo: { 'example-repo': true } },
    { id: 'web-infra-product', title: 'Product context', cat: 'example-repo', act: 'always', def: false, from: 'example-repo', repo: { 'example-repo': true } },
    { id: 'web-infra-tech', title: 'Tech stack', cat: 'example-repo', act: 'always', def: false, from: 'example-repo', repo: { 'example-repo': true } },
    { id: 'd2c-repo-conventions', title: 'Repo conventions (structure, BFF, features)', cat: 'example-repo', act: 'always', def: false, from: 'example-repo', repo: { 'example-repo': true, 'example-repo': true } },
    { id: 'seller-design-system', title: '@example-repo design system (32 KB)', cat: 'example-repo', act: 'glob', globs: 'src/**/*.tsx, src/**/*.css', def: false, from: 'example-repo', repo: { 'example-repo': true } }
  ];
  function globalOn(r) { return r.locked ? true : (r.global != null ? r.global : r.def); }
  function effective(r, ws) {
    if (r.locked) return { on: true, by: 'Locked' };
    if (r.repo && r.repo[ws] != null) return { on: r.repo[ws], by: 'This repo' };
    if (r.global != null) return { on: r.global, by: 'Global' };
    return { on: r.def, by: 'Rule default' };
  }
  function onCount(r) { return REPOS.filter(function (w) { return effective(r, w).on; }); }

  window.ACC4 = { shell: shell, subnav: subnav, pending: pending, ic: ic, sw: sw, LS: LS, applyTheme: applyTheme, REPOS: REPOS, RULES: RULES, globalOn: globalOn, effective: effective, onCount: onCount };
})();
