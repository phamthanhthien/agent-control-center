/* ACC mockups: shared shell (sidebar, top bar, theme, language, redact, confirm dialogs, ⌘K palette).
 * Load in <head> (synchronous) so the theme is applied before first paint:
 *   <script src="shell.js"></script>
 * Then at the end of <body>:  ACC.shell('overview');
 * Preferences are kept in localStorage: acc-theme (system|light|dark), acc-lang (en|vi),
 * acc-density (default|compact), acc-redact (0|1), acc-telemetry (0|1).
 * In the real app this maps to next-themes, next-intl and a small Zustand/cookie store. */
(function () {
  'use strict';
  var root = document.documentElement;
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem('acc-' + k); return v === null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('acc-' + k, v); } catch (e) {} }
  };
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : { matches: true, addEventListener: function () {} };

  /* ---------- theme / density / redact (applied immediately, before first paint) ---------- */
  function applyTheme() {
    var t = LS.get('theme', 'system');
    var dark = t === 'dark' || (t === 'system' && mq.matches);
    root.classList.toggle('dark', dark);
    root.dataset.themePref = t;
  }
  function applyDensity() { root.dataset.density = LS.get('density', 'default'); }
  function applyRedactClass() { root.classList.toggle('redact', LS.get('redact', '0') === '1'); }
  applyTheme(); applyDensity(); applyRedactClass();
  if (mq.addEventListener) mq.addEventListener('change', function () { if (LS.get('theme', 'system') === 'system') applyTheme(); });

  /* ---------- i18n (chrome only; overview.vi.html carries a fully translated page) ---------- */
  var T = {
    en: {
      g_monitor: 'Monitor', g_registry: 'Registry', g_integrate: 'Integrations', g_system: 'System',
      overview: 'Overview', sessions: 'Agent sessions', session: 'Session detail', workspaces: 'Workspaces', repo: 'Repo detail', drift: 'Drift', machines: 'Machines', activity: 'Activity',
      library: 'Rules & Skills', rule: 'Rule detail', skill: 'Skill detail', prompts: 'Prompts', agents: 'Agents', versions: 'Versions',
      targets: 'Targets', mcp: 'MCP & Hooks', speckit: 'Spec Kit', workflow: 'Workflow', console: 'Agent console',
      search: 'Search', settings: 'Settings', onboarding: 'Onboarding', states: 'UI states',
      search_ph: 'Search rules, skills, workspaces…', example: 'Example data', example_t: 'All data in this mockup is placeholder',
      local_mode: 'Local mode', all_mockups: 'All mockups', theme: 'Theme', light: 'Light', dark: 'Dark', system: 'System',
      lang: 'Language', redact_on: 'Names hidden. Click to show', redact_off: 'Hide workspace, repo and machine names',
      machine: 'Machine', machine_note: 'Detected at acc init. Read-only.', this_machine: 'this machine', manage_machines: 'All machines',
      skip: 'Skip to content', cancel: 'Cancel', confirm: 'Confirm', cli_equiv: 'CLI equivalent', copy: 'Copy',
      pal_ph: 'Type a command or search…', pal_empty: 'No results', pal_hint: '↑↓ to move · Enter to open · Esc to close',
      k_page: 'Pages', k_rule: 'Rules', k_skill: 'Skills', k_prompt: 'Prompts', k_agent: 'Agents', k_ws: 'Workspaces',
      phase1: 'Phase 1 is read-only here', soon: 'soon', later: 'Coming later',
      back_ws: 'Back to Workspaces', back_lib: 'Back to Rules & Skills', back_sessions: 'Back to Agent sessions', k_session: 'Sessions', info: 'More info', pal_drift: 'Workspaces › Drift'
    },
    vi: {
      g_monitor: 'Giám sát', g_registry: 'Registry', g_integrate: 'Tích hợp', g_system: 'Hệ thống',
      overview: 'Tổng quan', sessions: 'Phiên làm việc của AI', session: 'Chi tiết phiên', workspaces: 'Workspace', repo: 'Chi tiết repo', drift: 'Drift (lệch)', machines: 'Máy', activity: 'Hoạt động',
      library: 'Rules & Skills', rule: 'Chi tiết rule', skill: 'Chi tiết skill', prompts: 'Prompt', agents: 'Agent', versions: 'Phiên bản',
      targets: 'Adapter', mcp: 'MCP & Hooks', speckit: 'Spec Kit', workflow: 'Quy trình', console: 'Console agent',
      search: 'Tìm kiếm', settings: 'Cài đặt', onboarding: 'Thiết lập lần đầu', states: 'Trạng thái giao diện',
      search_ph: 'Tìm rule, skill, workspace…', example: 'Dữ liệu ví dụ', example_t: 'Mọi dữ liệu trong mockup này là dữ liệu mẫu',
      local_mode: 'Chế độ cục bộ', all_mockups: 'Tất cả mockup', theme: 'Giao diện', light: 'Sáng', dark: 'Tối', system: 'Theo hệ thống',
      lang: 'Ngôn ngữ', redact_on: 'Đang ẩn tên. Bấm để hiện', redact_off: 'Ẩn tên workspace, repo và máy',
      machine: 'Máy', machine_note: 'Tự phát hiện khi chạy acc init. Chỉ đọc.', this_machine: 'máy này', manage_machines: 'Tất cả máy',
      skip: 'Bỏ qua, tới nội dung', cancel: 'Huỷ', confirm: 'Xác nhận', cli_equiv: 'Lệnh CLI tương đương', copy: 'Sao chép',
      pal_ph: 'Gõ lệnh hoặc tìm kiếm…', pal_empty: 'Không có kết quả', pal_hint: '↑↓ di chuyển · Enter mở · Esc đóng',
      k_page: 'Trang', k_rule: 'Rule', k_skill: 'Skill', k_prompt: 'Prompt', k_agent: 'Agent', k_ws: 'Workspace',
      phase1: 'Phase 1 chỉ xem', soon: 'sắp có', later: 'Sẽ có sau',
      back_ws: 'Quay lại Workspace', back_lib: 'Quay lại Rules & Skills', back_sessions: 'Quay lại Phiên làm việc của AI', k_session: 'Phiên', info: 'Thông tin thêm', pal_drift: 'Workspace › Drift'
    }
  };
  var full = root.hasAttribute('data-i18n-full');
  var lang = full ? (root.getAttribute('lang') || 'en') : LS.get('lang', 'en');
  if (!T[lang]) lang = 'en';
  root.setAttribute('lang', lang);
  function t(k) { return (T[lang] && T[lang][k]) || T.en[k] || k; }

  /* ---------- icons (lucide-like, inline) ---------- */
  var I = {
    home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    book2: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    server: '<rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01M6 18h.01"/>',
    activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
    gitcompare: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M11 18H8a2 2 0 0 1-2-2V9"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    tick: '<path d="M20 6 9 17l-5-5"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
    x: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
    xs: '<path d="M18 6 6 18M6 6l12 12"/>',
    minus: '<circle cx="12" cy="12" r="10" stroke-dasharray="3 3"/><path d="M8 12h8"/>',
    loader: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    minusbar: '<path d="M5 12h14"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    chev: '<path d="m9 18 6-6-6-6"/>',
    chevd: '<path d="m6 9 6 6 6-6"/>',
    term: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
    infinity: '<path d="M6 16c5 0 7-8 12-8a4 4 0 0 1 0 8c-5 0-7-8-12-8a4 4 0 1 0 0 8"/>',
    asterisk: '<path d="M12 6v12"/><path d="M17.196 9 6.804 15"/><path d="m6.804 9 10.392 6"/>',
    sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
    wand: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    laptop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    play: '<path d="M6 3l14 9-14 9z"/>',
    stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
    settings: '<path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/>',
    eye: '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c4.5 0 8.3 2.9 9.94 7a10.7 10.7 0 0 1-1.68 2.9M6.61 6.61A10.7 10.7 0 0 0 2.06 12c1.64 4.1 5.44 7 9.94 7a10.4 10.4 0 0 0 5.39-1.61"/><path d="m2 2 20 20"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
    tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
    bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2M20 14h2M15 13v2M9 13v2"/>',
    layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    command: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
    download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
    arrow: '<path d="M5 12h14M12 5l7 7-7 7"/>',
    flag: '<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528"/>',
    xs2: '<path d="M18 6 6 18M6 6l12 12"/>',
    messages: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
    pointer: '<path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z"/>',
    pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105a6 6 0 0 1-7.94 7.94L6.9 20.1a2.12 2.12 0 0 1-3-3l6.46-6.46a6 6 0 0 1 7.94-7.94z"/>',
    gitbranch: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
    bug: '<path d="m8 2 1.88 1.88M14.12 3.88 16 2M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6M12 20v-9M6.53 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4"/>'
  };
  function ic(n, c) {
    return '<svg class="i ' + (c || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (I[n] || '') + '</svg>';
  }
  function hydrate(r) {
    (r || document).querySelectorAll('[data-i]').forEach(function (e) {
      var tpl = document.createElement('template');
      tpl.innerHTML = ic(e.dataset.i, e.getAttribute('class') || '');
      e.replaceWith(tpl.content.firstChild);
    });
  }

  /* ---------- navigation model ---------- */
  var NAV = [
    ['monitor', [['overview', 'overview.html', 'home'], ['sessions', 'sessions.html', 'messages'], ['workspaces', 'workspaces-drift.html', 'folder', '3'], ['machines', 'machines.html', 'laptop'], ['activity', 'activity.html', 'activity']]],
    ['registry', [['library', 'library.html', 'book'], ['prompts', 'prompts.html', 'term'], ['agents', 'agents.html', 'bot'], ['versions', 'versions.html', 'tag']]],
    ['integrate', [['targets', 'targets.html', 'plug'], ['mcp', 'mcp-hooks.html', 'server'], ['speckit', 'speckit.html', 'layers'], ['workflow', 'workflow.html', 'zap'], ['console', 'agent-console.html', 'play']]],
    ['system', [['search', 'search.html', 'search'], ['settings', 'settings.html', 'settings'], ['onboarding', 'onboarding.html', 'flag'], ['states', 'states.html', 'info']]]
  ];
  /* Detail pages are NOT in the sidebar. They are reached by drill-down and describe their own trail:
   * parent = sidebar item to highlight, trail = intermediate crumbs [labelKey|text, href], back = [labelKey, href].
   * Override per page: ACC.shell('repo', { title: 'shop-web', crumbs: [...], parent: 'workspaces', back: [...] }) */
  var DETAIL = {
    repo: { parent: 'workspaces', trail: [['workspaces', 'workspaces-drift.html']], back: ['back_ws', 'workspaces-drift.html'] },
    rule: { parent: 'library', trail: [['g_registry', 'library.html'], ['library', 'library.html']], back: ['back_lib', 'library.html'] },
    skill: { parent: 'library', trail: [['g_registry', 'library.html'], ['library', 'library.html#skills']], back: ['back_lib', 'library.html#skills'] },
    session: { parent: 'sessions', trail: [['sessions', 'sessions.html']], back: ['back_sessions', 'sessions.html'] }
  };
  var MACHINES = [['my-mac', 'darwin', true], ['my-pc', 'win32', false]];

  /* ---------- breadcrumbs ---------- */
  function crumbHtml(trail, title) {
    var lab = function (k) { return T.en[k] ? t(k) : k; };
    var sepc = ic('chev', 'size-3.5 shrink-0');
    return '<a href="overview.html" class="hover:text-foreground hover:underline">ACC</a>' + trail.map(function (c) {
      return sepc + '<a href="' + c[1] + '" class="whitespace-nowrap hover:text-foreground hover:underline">' + lab(c[0]) + '</a>';
    }).join('') + sepc + '<span class="truncate text-foreground" aria-current="page">' + title + '</span>';
  }
  /* Re-render only the breadcrumb (used by tabbed pages, e.g. Workspaces › Drift). title: string or T key. */
  function setCrumbs(trail, title) {
    var el = document.getElementById('acc-crumbs'); if (!el) return;
    el.innerHTML = crumbHtml(trail || [], T.en[title] ? t(title) : title);
    hydrate(el); redactApply();
  }

  /* ---------- shell ---------- */
  function shell(active, opts) {
    if (typeof opts === 'string') opts = { title: opts };
    opts = opts || {};
    var det = DETAIL[active] || {};
    var parent = opts.parent || det.parent || active;
    var trail = opts.crumbs || det.trail || [];
    var back = opts.back || det.back;
    var title = opts.title || (T.en[active] ? t(active) : active);
    var lab = function (k) { return T.en[k] ? t(k) : k; };
    var sepc = ic('chev', 'size-3.5 shrink-0');
    var crumbs = crumbHtml(trail, title);
    var nav = document.getElementById('nav'), top = document.getElementById('top');
    nav.classList.add('overflow-hidden');
    nav.innerHTML =
      '<div class="flex h-13 shrink-0 items-center gap-2 border-b border-sidebar-border px-4"><span class="grid size-6 place-items-center rounded-md bg-primary text-xs font-bold text-primary-foreground">A</span><b class="text-sm">Agent Control Center</b></div>' +
      '<nav class="flex-1 space-y-3 overflow-y-auto p-2" aria-label="Primary">' + NAV.map(function (g) {
        return '<div><p class="lbl px-2 pb-1">' + t('g_' + g[0]) + '</p><div class="space-y-0.5">' + g[1].map(function (n) {
          return '<a class="navi" href="' + n[1] + '"' + (n[0] === parent ? ' aria-current="page"' : '') + '>' + ic(n[2]) + '<span class="flex-1">' + t(n[0]) + '</span>' + (n[3] ? '<span class="chip st-drift">' + n[3] + '</span>' : '') + '</a>';
        }).join('') + '</div></div>';
      }).join('') + '</nav>' +
      '<div class="shrink-0 border-t border-sidebar-border p-3 text-xs text-muted-foreground"><p class="mono">127.0.0.1:3737</p><p>' + t('local_mode') + ' · <a href="index.html" class="underline">' + t('all_mockups') + '</a></p></div>';

    var themeBtn = function (v, icon) {
      return '<button type="button" data-theme="' + v + '" class="grid h-7 w-7 place-items-center rounded-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="' + t(v) + '" title="' + t(v) + '">' + ic(icon) + '</button>';
    };
    var alt = full ? { en: root.getAttribute('data-alt-en'), vi: root.getAttribute('data-alt-vi') } : null;
    var langBtn = function (l) {
      var cur = lang === l ? ' aria-current="true"' : '';
      return alt ? '<a href="' + alt[l] + '" data-lang="' + l + '"' + cur + ' class="langb">' + l.toUpperCase() + '</a>'
                 : '<button type="button" data-lang="' + l + '"' + cur + ' class="langb">' + l.toUpperCase() + '</button>';
    };
    top.innerHTML =
      '<nav id="acc-crumbs" aria-label="Breadcrumb" class="flex min-w-0 shrink-0 items-center gap-1 text-[13px] text-muted-foreground">' + crumbs + '</nav>' +
      '<button type="button" id="acc-pal-open" class="btn mx-auto w-full min-w-0 max-w-sm justify-start font-normal text-muted-foreground">' + ic('search') + '<span class="truncate">' + t('search_ph') + '</span><span class="kbd ml-auto">⌘K</span></button>' +
      '<span class="tag hidden 2xl:inline-flex" title="' + t('example_t') + '">' + t('example') + '</span>' +
      '<details class="relative" id="acc-mach"><summary class="btn mono list-none" aria-label="' + t('machine') + '">' + ic('laptop', 'size-3.5') + 'my-mac' + ic('chevd', 'size-3.5') + '</summary>' +
        '<div class="absolute right-0 top-9 z-40 w-64 rounded-lg border bg-popover p-1 text-[13px] text-popover-foreground shadow-md">' +
        MACHINES.map(function (m) { return '<a href="machines.html" class="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent">' + ic('laptop') + '<span class="mono flex-1">' + m[0] + '</span>' + (m[2] ? '<span class="tag">' + t('this_machine') + '</span>' : '<span class="text-xs text-muted-foreground">' + m[1] + '</span>') + '</a>'; }).join('') +
        '<p class="border-t px-2 py-1.5 text-xs text-muted-foreground">' + t('machine_note') + '</p></div></details>' +
      '<span class="tag mono hidden xl:inline-flex">rules@1.3.0</span>' +
      '<div class="flex shrink-0 rounded-md border bg-muted p-0.5" role="group" aria-label="' + t('lang') + '">' + langBtn('en') + langBtn('vi') + '</div>' +
      '<button type="button" id="acc-redact" class="btn btn-g px-2" aria-pressed="false"></button>' +
      '<div class="flex shrink-0 rounded-md border bg-muted p-0.5" role="group" aria-label="' + t('theme') + '">' + themeBtn('light', 'sun') + themeBtn('dark', 'moon') + themeBtn('system', 'monitor') + '</div>';
    hydrate(document);
    if (back) {
      var h1 = document.querySelector('#main h1');
      if (h1 && !document.querySelector('[data-back]')) h1.insertAdjacentHTML('beforebegin', '<a href="' + back[1] + '" data-back class="mb-1 flex w-fit items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">' + ic('arrow', 'size-3.5 rotate-180') + t(back[0]) + '</a>');
    }
    hydrate(document);
    apply(document);
    syncControls();
    wire();
    redactApply();
  }

  function syncControls() {
    var th = LS.get('theme', 'system');
    document.querySelectorAll('[data-theme]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.theme === th)); });
    var on = LS.get('redact', '0') === '1';
    var rb = document.getElementById('acc-redact');
    if (rb) { rb.setAttribute('aria-pressed', String(on)); rb.setAttribute('aria-label', on ? t('redact_on') : t('redact_off')); rb.title = on ? t('redact_on') : t('redact_off'); rb.innerHTML = ic(on ? 'eyeoff' : 'eye'); }
    document.querySelectorAll('[data-pref]').forEach(function (b) {
      var k = b.dataset.pref, v = b.dataset.val;
      if (b.getAttribute('role') === 'switch') b.setAttribute('aria-checked', String(LS.get(k, k === 'telemetry' ? '1' : '0') === '1'));
      else b.setAttribute('aria-pressed', String(LS.get(k, k === 'theme' ? 'system' : k === 'lang' ? 'en' : 'default') === v));
    });
  }

  function setPref(k, v) {
    LS.set(k, v);
    if (k === 'theme') applyTheme();
    if (k === 'density') applyDensity();
    if (k === 'redact') { applyRedactClass(); redactApply(); }
    if (k === 'lang' && !full) { location.reload(); return; }
    syncControls();
  }

  var wired = false;
  function wire() {
    if (wired) return; wired = true;
    document.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-theme],[data-lang],#acc-redact,[data-pref],[data-confirm],#acc-pal-open,[data-copy]') : null;
      if (!el) { var m = document.getElementById('acc-mach'); if (m && m.open && !m.contains(e.target)) m.open = false; return; }
      if (el.dataset.theme) setPref('theme', el.dataset.theme);
      else if (el.dataset.lang) { LS.set('lang', el.dataset.lang); if (el.tagName === 'BUTTON') setPref('lang', el.dataset.lang); }
      else if (el.id === 'acc-redact') setPref('redact', LS.get('redact', '0') === '1' ? '0' : '1');
      else if (el.dataset.pref) {
        if (el.getAttribute('role') === 'switch') setPref(el.dataset.pref, el.getAttribute('aria-checked') === 'true' ? '0' : '1');
        else setPref(el.dataset.pref, el.dataset.val);
      }
      else if (el.dataset.confirm) confirmDialog(el.dataset.confirm, el);
      else if (el.id === 'acc-pal-open') openPalette();
      else if (el.dataset.copy) { try { navigator.clipboard.writeText(el.dataset.copy); } catch (x) {} }
    });
    document.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
      else if (e.key === '?' && !/^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '')) { e.preventDefault(); openShortcuts(); }
    });
  }

  /* ---------- redact names (telemetry privacy) ---------- */
  /* The mockup masks its own sample names. The dashboard builds the list from the registered workspaces and machines. */
  var NAME_RE = /\b(shop-web(?:-global)?|admin-portal|staff-portal|infra-tools|catalog-module-v2|mobile-bff|marketing-site)\b|\b(my-(?:mac|pc))\b/g;
  var orig = new WeakMap(), obs = null, queued = false;
  function maskText(s) { return s.replace(NAME_RE, function (m, r) { return r ? 'repo-•••' : 'machine-•••'; }); }
  function redactApply() {
    if (!document.body) return;
    var on = LS.get('redact', '0') === '1';
    if (obs) obs.disconnect();
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), n, list = [];
    while ((n = w.nextNode())) { var p = n.parentElement; if (p && /^(SCRIPT|STYLE|TEXTAREA|TEMPLATE)$/.test(p.tagName)) continue; list.push(n); }
    list.forEach(function (node) {
      if (on) { var m = maskText(node.nodeValue); if (m !== node.nodeValue) { if (!orig.has(node)) orig.set(node, node.nodeValue); node.nodeValue = m; } }
      else if (orig.has(node)) { node.nodeValue = orig.get(node); orig.delete(node); }
    });
    if (!obs) obs = new MutationObserver(function () { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; if (LS.get('redact', '0') === '1') redactApply(); }); });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  /* ---------- confirmation dialogs (write actions, Phase 1) ---------- */
  var CONFIRM = {
    restore: { en: ['Restore 3 files from source?', 'The hand edits in shop-web will be overwritten with the files generated from rules@1.3.0. Review the diff first. This cannot be undone from the UI.', 'Restore from source'], vi: ['Khôi phục 3 file từ nguồn?', 'Các chỉnh sửa tay trong shop-web sẽ bị ghi đè bằng file sinh từ rules@1.3.0. Hãy xem diff trước. Không hoàn tác được từ giao diện.', 'Khôi phục từ nguồn'], cli: 'acc sync shop-web --force', danger: true },
    syncAll: { en: ['Sync all 5 workspaces?', 'Runs sync for every registered workspace on my-mac at rules@1.3.0. Files tracked by git are left alone (tracked-skipped). Drifted files are reported, not overwritten.', 'Sync all'], vi: ['Đồng bộ cả 5 workspace?', 'Chạy sync cho mọi workspace đã đăng ký trên my-mac ở rules@1.3.0. File đã được git theo dõi sẽ không bị đụng tới (tracked-skipped). File drift chỉ được báo cáo, không bị ghi đè.', 'Đồng bộ tất cả'], cli: 'acc sync --all', danger: false },
    syncRepo: { en: ['Sync shop-web?', 'Writes generated files for the enabled adapters (Cursor, Kiro, AGENTS.md). Run the dry run first to see the file list.', 'Sync repo'], vi: ['Đồng bộ shop-web?', 'Ghi các file sinh cho adapter đang bật (Cursor, Kiro, AGENTS.md). Nên chạy dry run trước để xem danh sách file.', 'Đồng bộ repo'], cli: 'acc sync shop-web', danger: false },
    disableTarget: { en: ['Disable this adapter?', 'ACC stops updating its generated files in this workspace. Files already on disk stay where they are. You can enable it again at any time.', 'Disable adapter'], vi: ['Tắt adapter này?', 'ACC ngừng cập nhật các file đã sinh của adapter trong workspace này. File đã có trên đĩa vẫn giữ nguyên. Có thể bật lại bất cứ lúc nào.', 'Tắt adapter'], cli: 'acc target disable cursor --workspace shop-web', danger: false },
    speckitUpdate: { en: ['Update preset team-fe to 1.3.0?', 'Re-applies the preset in 4 workspaces. Files owned by Spec Kit (.specify/, command files) are rewritten by Spec Kit itself; ACC only records the new version.', 'Update preset'], vi: ['Cập nhật preset team-fe lên 1.3.0?', 'Áp dụng lại preset cho 4 workspace. File do Spec Kit quản lý (.specify/, file lệnh) do chính Spec Kit ghi lại; ACC chỉ ghi nhận phiên bản mới.', 'Cập nhật preset'], cli: 'acc speckit preset update team-fe', danger: false },
    installHooks: { en: ['Install session hooks?', 'Adds small telemetry hooks for Cursor and Kiro in every registered repo (per repo, or user scope when the repo already commits its own hook file). Claude Code and Codex stay off. Hooks never block your agent and store no prompts or code.', 'Install hooks'], vi: ['Cài hooks theo dõi phiên?', 'Thêm hook telemetry nhỏ cho Cursor và Kiro ở mọi repo đã đăng ký (theo từng repo, hoặc cấp máy khi repo đã commit file hook riêng). Claude Code và Codex vẫn tắt. Hook không bao giờ chặn agent và không lưu prompt hay code.', 'Cài hooks'], cli: 'acc hooks install --all', danger: false },
    removeAdapter: { en: ['Remove this adapter?', 'Removes the adapter from the registry config. Generated files are not deleted from your repos.', 'Remove adapter'], vi: ['Gỡ adapter này?', 'Gỡ adapter khỏi cấu hình registry. File đã sinh trong repo không bị xoá.', 'Gỡ adapter'], cli: 'acc target remove <id>', danger: true }
  };
  function dlg() {
    var d = document.getElementById('acc-dlg');
    if (!d) { d = document.createElement('dialog'); d.id = 'acc-dlg'; d.className = 'acc-dlg'; document.body.appendChild(d); }
    return d;
  }
  function confirmMarkup(key, withClose, repo) {
    var c = CONFIRM[key]; var s = c[lang] || c.en;
    var sub = function (x) { return repo && key === 'syncRepo' ? x.split('shop-web').join(repo) : x; };
    var cli = sub(c.cli);
    return '<form method="dialog" class="w-[min(30rem,92vw)]"><div class="space-y-3 p-5">' +
      '<div class="flex items-start gap-3"><span class="grid size-8 shrink-0 place-items-center rounded-full ' + (c.danger ? 'bg-error/15 text-error' : 'bg-primary/15 text-primary') + '">' + ic(c.danger ? 'alert' : 'refresh') + '</span><div><h2 class="text-[15px] font-semibold">' + sub(s[0]) + '</h2><p class="mt-1 text-[13px] text-muted-foreground">' + sub(s[1]) + '</p></div></div>' +
      '<div><p class="lbl mb-1">' + t('cli_equiv') + '</p><div class="flex items-center gap-2 rounded-md border bg-muted px-3 py-2"><code class="mono flex-1 truncate text-xs">' + cli + '</code><button type="button" class="btn btn-g h-6 px-1.5" data-copy="' + cli + '" aria-label="' + t('copy') + '">' + ic('copy') + '</button></div></div></div>' +
      '<div class="flex justify-end gap-2 border-t bg-muted/40 px-5 py-3"><button value="cancel" class="btn">' + t('cancel') + '</button><button value="ok" class="btn ' + (c.danger ? 'btn-d' : 'btn-p') + '">' + sub(s[2]) + '</button></div></form>';
  }
  function confirmDialog(key, trigger, onOk) {
    if (!CONFIRM[key]) return;
    var d = dlg(); d.innerHTML = confirmMarkup(key, false, trigger && trigger.dataset ? trigger.dataset.repo : ''); hydrate(d); redactApply();
    d.returnValue = '';
    d.addEventListener('close', function h() { d.removeEventListener('close', h); if (d.returnValue === 'ok' && onOk) onOk(); if (trigger && trigger.focus) trigger.focus(); });
    if (d.showModal) d.showModal();
  }

  /* ---------- command palette (⌘K) ---------- */
  var PAL = [
    ['k_page', 'home', 'Overview', 'overview.html', ''], ['k_page', 'messages', 'Agent sessions', 'sessions.html', '2 running'], ['k_page', 'folder', 'Workspaces', 'workspaces-drift.html', ''], ['k_page', 'gitcompare', 'Drift', 'workspaces-drift.html#drift', '3 open'], ['k_page', 'settings', 'Settings', 'settings.html', ''], ['k_page', 'laptop', 'Machines', 'machines.html', ''],
    ['k_rule', 'book', 'core/security-baseline', 'rule-detail.html', 'always · locked · critical'], ['k_rule', 'book', 'framework/nextjs-app-router', 'rule-detail.html', 'glob'], ['k_rule', 'book', 'framework/graphql-apollo', 'rule-detail.html', 'glob'], ['k_rule', 'book', 'ui/tailwind-shadcn', 'rule-detail.html', 'glob'],
    ['k_skill', 'wand', 'speckit-plan', 'skill-detail.html', 'auto'], ['k_skill', 'wand', 'frontend-testing', 'skill-detail.html', 'auto'], ['k_skill', 'wand', 'review-pr', 'skill-detail.html', 'manual'],
    ['k_prompt', 'term', 'daily-report', 'prompts.html', '/acc:daily-report'], ['k_prompt', 'term', 'speckit-specify', 'prompts.html', '/acc:speckit-specify'],
    ['k_agent', 'bot', 'reviewer', 'agents.html', 'subagent'], ['k_agent', 'bot', 'planner', 'agents.html', 'subagent'],
    ['k_session', 'messages', 'ses_01J9X4KQ7A', 'session-detail.html', 'kiro · infra-tools'], ['k_session', 'messages', 'ses_01J9X2M8RC', 'session-detail.html', 'cursor · shop-web'],
    ['k_ws', 'folder', 'shop-web', 'repo-detail.html', 'drift 3'], ['k_ws', 'folder', 'shop-web-global', 'repo-detail.html', 'synced'], ['k_ws', 'folder', 'infra-tools', 'repo-detail.html', 'synced'], ['k_ws', 'folder', 'admin-portal', 'repo-detail.html', 'syncing']
  ];
  function paletteMarkup(q, sel) {
    q = (q || '').toLowerCase();
    var rows = PAL.filter(function (r) { return !q || r[2].toLowerCase().indexOf(q) > -1; });
    var out = '', last = '', i = 0;
    rows.forEach(function (r) {
      if (r[0] !== last) { out += '<p class="lbl px-3 pb-1 pt-3">' + t(r[0]) + '</p>'; last = r[0]; }
      out += '<a href="' + r[3] + '" role="option" aria-selected="' + (i === (sel || 0)) + '" class="flex items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-accent aria-selected:bg-accent">' + ic(r[1], 'text-muted-foreground') + '<span class="' + (r[0] === 'k_page' ? '' : 'mono') + ' flex-1 truncate">' + (r[0] === 'k_page' ? t(({ Overview: 'overview', 'Agent sessions': 'sessions', Workspaces: 'workspaces', Drift: 'pal_drift', Settings: 'settings', Machines: 'machines' })[r[2]]) : r[2]) + '</span><span class="text-xs text-muted-foreground">' + r[4] + '</span></a>';
      i++;
    });
    return rows.length ? out : '<p class="px-3 py-6 text-center text-[13px] text-muted-foreground">' + t('pal_empty') + '</p>';
  }
  function paletteFrame(q, sel) {
    return '<div class="flex items-center gap-2 border-b px-3">' + ic('search', 'text-muted-foreground') + '<input id="acc-pal-q" class="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" placeholder="' + t('pal_ph') + '" value="' + (q || '') + '" aria-label="' + t('search') + '" autocomplete="off"><span class="kbd">Esc</span></div>' +
      '<div id="acc-pal-list" role="listbox" class="max-h-80 overflow-auto pb-2">' + paletteMarkup(q, sel) + '</div>' +
      '<div class="border-t bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">' + t('pal_hint') + '</div>';
  }
  function openPalette() {
    var d = document.getElementById('acc-pal');
    if (!d) { d = document.createElement('dialog'); d.id = 'acc-pal'; d.className = 'acc-dlg acc-pal'; document.body.appendChild(d); }
    d.innerHTML = '<div class="w-[min(36rem,92vw)]">' + paletteFrame('', 0) + '</div>'; hydrate(d);
    var sel = 0;
    var q = d.querySelector('#acc-pal-q'), list = d.querySelector('#acc-pal-list');
    var refresh = function () { list.innerHTML = paletteMarkup(q.value, sel); hydrate(list); redactApply(); };
    q.addEventListener('input', function () { sel = 0; refresh(); });
    q.addEventListener('keydown', function (e) {
      var opts = list.querySelectorAll('[role=option]');
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, opts.length - 1); refresh(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); refresh(); }
      if (e.key === 'Enter' && opts[sel]) location.href = opts[sel].getAttribute('href');
    });
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    if (!d.open && d.showModal) d.showModal();
    q.focus();
  }

  /* ---------- keyboard shortcuts dialog (?) ---------- */
  var KEYS = [['⌘K / Ctrl K', 'Command palette'], ['/', 'Focus search'], ['g o', 'Go to Overview'], ['g l', 'Go to Library'], ['g t', 'Go to Targets'], ['g w', 'Go to Workspaces'], ['g m', 'Go to MCP & Hooks'], ['g a', 'Go to Activity'], ['j / k', 'Move in lists'], ['Esc', 'Close overlay'], ['?', 'This list']];
  function openShortcuts() {
    var d = dlg();
    d.innerHTML = '<form method="dialog" class="w-[min(26rem,92vw)]"><div class="border-b px-5 py-3"><h2 class="text-[15px] font-semibold">Keyboard shortcuts</h2></div><dl class="grid grid-cols-[8rem_1fr] gap-y-2 px-5 py-4 text-[13px]">' +
      KEYS.map(function (k) { return '<dt><span class="kbd">' + k[0] + '</span></dt><dd class="text-muted-foreground">' + k[1] + '</dd>'; }).join('') +
      '</dl><div class="flex justify-end border-t bg-muted/40 px-5 py-3"><button value="close" class="btn">' + t('cancel') + '</button></div></form>';
    if (d.showModal) d.showModal();
  }

  /* ---------- glossary (tooltips) + page dictionaries (hints) ----------
   * Glossary keys are "tip.<name>". Markup: <span data-tip="delivery"></span> renders an ⓘ button;
   * <span class="chip" data-tip="st_drift">Drift 3</span> makes the badge itself the trigger.
   * Page hints: <p data-hint="repo.rules"></p> reads "hint.repo.rules" from the dictionary.
   * Page strings: <span data-t="key"></span>. Pages register extras with ACC.dict({ key: {en, vi} }). */
  var GL = {
    'tip.delivery': { en: '<b>Delivery</b>: how generated files live in the repo. <b>local</b>: files are written but kept out of git through <code>.git/info/exclude</code>. <b>committed</b>: generated files are committed to the repo.', vi: '<b>Delivery</b>: cách file sinh ra nằm trong repo. <b>local</b>: file được ghi nhưng không vào git nhờ <code>.git/info/exclude</code>. <b>committed</b>: file sinh ra được commit vào repo.' },
    'tip.delivery_local': { en: '<b>local</b>: generated files are written to disk and kept out of git through <code>.git/info/exclude</code>.', vi: '<b>local</b>: file sinh ra được ghi vào đĩa và không vào git nhờ <code>.git/info/exclude</code>.' },
    'tip.delivery_committed': { en: '<b>committed</b>: generated files are committed to the repo, so every clone gets them.', vi: '<b>committed</b>: file sinh ra được commit vào repo, mọi bản clone đều có.' },
    'tip.content': { en: '<b>Content mode</b>: how many rules are written as files. <b>full</b>: all rules as files. <b>hybrid</b>: bootstrap rule, critical rules, MCP config and hooks stay in the repo; the rest comes from ACC MCP. <b>mcp-only</b>: only bootstrap + MCP config; ACC MCP serves everything else.', vi: '<b>Content mode</b>: bao nhiêu rule được ghi thành file. <b>full</b>: toàn bộ rule dạng file. <b>hybrid</b>: repo giữ bootstrap rule, rule critical, cấu hình MCP và hooks; phần còn lại lấy qua ACC MCP. <b>mcp-only</b>: chỉ bootstrap + cấu hình MCP; mọi thứ khác do ACC MCP phục vụ.' },
    'tip.mode_full': { en: '<b>full</b>: every rule is written as a file in the repo.', vi: '<b>full</b>: mọi rule được ghi thành file trong repo.' },
    'tip.mode_hybrid': { en: '<b>hybrid</b>: the repo keeps the bootstrap rule, critical rules, MCP config and hooks. Other rules are served by ACC MCP.', vi: '<b>hybrid</b>: repo giữ bootstrap rule, rule critical, cấu hình MCP và hooks. Các rule khác do ACC MCP phục vụ.' },
    'tip.mode_mcp': { en: '<b>mcp-only</b>: only the bootstrap rule and MCP config are written. ACC MCP serves everything else.', vi: '<b>mcp-only</b>: chỉ ghi bootstrap rule và cấu hình MCP. Mọi thứ khác do ACC MCP phục vụ.' },
    'tip.rulesver': { en: '<b>Rules version</b>: semver of the registry snapshot this repo is pinned to. “1.2.0 → 1.3.0” means an update is being applied.', vi: '<b>Rules version</b>: semver của bản snapshot registry mà repo này đang ghim. “1.2.0 → 1.3.0” nghĩa là đang áp dụng bản cập nhật.' },
    'tip.rulemode': { en: '<b>Rule mode</b>: when a rule is applied. <b>always</b>: every session. <b>glob</b>: when touched paths match the pattern. <b>auto</b>: the agent picks it by its description. <b>manual</b>: only when the user invokes it.', vi: '<b>Rule mode</b>: khi nào rule được áp dụng. <b>always</b>: mọi session. <b>glob</b>: khi đường dẫn đang sửa khớp pattern. <b>auto</b>: agent tự chọn dựa trên mô tả. <b>manual</b>: chỉ khi người dùng gọi.' },
    'tip.mode_always': { en: '<b>always</b>: applied in every session.', vi: '<b>always</b>: áp dụng ở mọi session.' },
    'tip.mode_glob': { en: '<b>glob</b>: applied when the files being touched match the glob pattern.', vi: '<b>glob</b>: áp dụng khi file đang sửa khớp glob pattern.' },
    'tip.mode_auto': { en: '<b>auto</b>: the agent decides from the rule description.', vi: '<b>auto</b>: agent tự quyết định dựa trên mô tả của rule.' },
    'tip.mode_manual': { en: '<b>manual</b>: applied only when the user invokes it.', vi: '<b>manual</b>: chỉ áp dụng khi người dùng gọi.' },
    'tip.scope': { en: '<b>Scope</b>: <b>user</b> applies to you on every project on this machine. <b>workspace</b> applies only inside one repo.', vi: '<b>Scope</b>: <b>user</b> áp dụng cho bạn ở mọi project trên máy này. <b>workspace</b> chỉ áp dụng trong một repo.' },
    'tip.flags': { en: '<b>Flags</b>: <b>locked</b> cannot be edited or overridden locally; drift is restored automatically. <b>critical</b> is always written as a file, even in hybrid and mcp-only.', vi: '<b>Flags</b>: <b>locked</b> không thể sửa hay ghi đè ở local; drift được tự khôi phục. <b>critical</b> luôn được ghi thành file, kể cả ở hybrid và mcp-only.' },
    'tip.flag_locked': { en: '<b>locked</b>: cannot be edited or overridden locally. Drift is restored automatically.', vi: '<b>locked</b>: không thể sửa hay ghi đè ở local. Drift được tự khôi phục.' },
    'tip.flag_critical': { en: '<b>critical</b>: always written as a file in the repo, even in hybrid and mcp-only.', vi: '<b>critical</b>: luôn được ghi thành file trong repo, kể cả ở hybrid và mcp-only.' },
    'tip.via': { en: '<b>Delivered via</b>: <b>file</b> means written into the repo. <b>MCP</b> means the agent fetches it from the ACC MCP server on demand.', vi: '<b>Delivered via</b>: <b>file</b> nghĩa là được ghi vào repo. <b>MCP</b> nghĩa là agent lấy từ ACC MCP server khi cần.' },
    'tip.via_file': { en: '<b>file</b>: written into the repo by sync.', vi: '<b>file</b>: được ghi vào repo khi sync.' },
    'tip.via_mcp': { en: '<b>MCP</b>: not written to the repo. The agent fetches it from the ACC MCP server on demand.', vi: '<b>MCP</b>: không ghi vào repo. Agent lấy từ ACC MCP server khi cần.' },
    'tip.st_drift': { en: '<b>Drift</b>: a generated file on disk no longer matches what ACC rendered (hash differs). The number is how many files differ.', vi: '<b>Drift</b>: file sinh ra trên đĩa không còn khớp với bản ACC render (hash khác). Con số là số file bị lệch.' },
    'tip.st_synced': { en: '<b>Synced</b>: every generated file matches the expected hash.', vi: '<b>Synced</b>: mọi file sinh ra đều khớp hash mong đợi.' },
    'tip.st_skipped': { en: '<b>Skipped</b>: the file is already tracked by git, so ACC leaves it alone (tracked-skipped).', vi: '<b>Skipped</b>: file đã được git theo dõi nên ACC không đụng tới (tracked-skipped).' },
    'tip.st_disabled': { en: '<b>Disabled</b>: turned off for this workspace. ACC stops updating its files; files already on disk stay.', vi: '<b>Disabled</b>: đã tắt cho workspace này. ACC ngừng cập nhật file; file đã có trên đĩa vẫn giữ.' },
    'tip.st_running': { en: '<b>Running</b>: a sync is in progress right now.', vi: '<b>Running</b>: đang có một lần sync chạy.' },
    'tip.st_error': { en: '<b>Error</b>: the last run failed, for example the path was not found. Open the item for details.', vi: '<b>Error</b>: lần chạy gần nhất thất bại, ví dụ không tìm thấy đường dẫn. Mở mục để xem chi tiết.' },
    'tip.hash_expected': { en: '<b>Expected hash</b>: sha256 of the output ACC renders from the registry for this file.', vi: '<b>Expected hash</b>: sha256 của nội dung ACC render từ registry cho file này.' },
    'tip.hash_actual': { en: '<b>Actual hash</b>: sha256 of the file currently on disk. If it differs from the expected hash, the file has drifted.', vi: '<b>Actual hash</b>: sha256 của file hiện có trên đĩa. Nếu khác expected hash thì file đã drift.' },
    'tip.transport': { en: '<b>MCP transport</b>: how the agent talks to the server. <b>stdio</b> starts a local process. <b>http</b> connects to a URL.', vi: '<b>MCP transport</b>: cách agent nói chuyện với server. <b>stdio</b> chạy một process cục bộ. <b>http</b> kết nối tới một URL.' },
    'tip.transport_stdio': { en: '<b>stdio</b>: the agent starts the server as a local process and talks over stdin/stdout.', vi: '<b>stdio</b>: agent chạy server như process cục bộ và giao tiếp qua stdin/stdout.' },
    'tip.transport_http': { en: '<b>http</b>: the agent connects to the server at a URL.', vi: '<b>http</b>: agent kết nối tới server qua một URL.' },
    'tip.hooks': { en: '<b>Hook events</b>: moments in an agent session where ACC runs a small command, for example to check or restore files.', vi: '<b>Hook events</b>: các thời điểm trong session agent mà ACC chạy một lệnh nhỏ, ví dụ để kiểm tra hoặc khôi phục file.' },
    'tip.hook_sessionStart': { en: '<b>sessionStart</b>: runs when an agent session opens. ACC checks hashes and restores locked and critical files.', vi: '<b>sessionStart</b>: chạy khi một session agent mở. ACC kiểm tra hash và khôi phục file locked, critical.' },
    'tip.hook_postToolUse': { en: '<b>postToolUse</b>: runs after the agent uses a tool, such as editing a file. ACC records any drift it caused.', vi: '<b>postToolUse</b>: chạy sau khi agent dùng một tool, ví dụ sửa file. ACC ghi nhận drift do thao tác đó gây ra.' },
    'tip.hook_preToolUse': { en: '<b>preToolUse</b>: runs before the agent uses a tool. Can warn or block a change to a locked file.', vi: '<b>preToolUse</b>: chạy trước khi agent dùng một tool. Có thể cảnh báo hoặc chặn việc sửa file locked.' },
    'tip.hook_stop': { en: '<b>stop</b>: runs when the agent finishes its turn. ACC does a final drift check.', vi: '<b>stop</b>: chạy khi agent kết thúc lượt làm việc. ACC kiểm tra drift lần cuối.' },
    'tip.adapter': { en: '<b>Adapter</b>: the generator for one AI tool (Cursor, Kiro, AGENTS.md…). It turns registry content into that tool’s files.', vi: '<b>Adapter</b>: bộ sinh file cho một công cụ AI (Cursor, Kiro, AGENTS.md…). Nó biến nội dung registry thành file của công cụ đó.' },
    'tip.adapters_count': { en: '<b>Adapters</b>: enabled adapters out of all available ones for this repo. Hover the icons to see which.', vi: '<b>Adapters</b>: số adapter đang bật trên tổng số adapter khả dụng cho repo này. Rê chuột lên icon để xem cụ thể.' },
    'tip.last_sync': { en: '<b>Last sync</b>: when ACC last wrote or verified this repo’s generated files, and on which machine.', vi: '<b>Last sync</b>: lần gần nhất ACC ghi hoặc xác minh file sinh của repo này, và trên máy nào.' },
    'tip.sessions': { en: '<b>Agent sessions</b>: each time you open a chat with an AI tool in a repo. ACC keeps only metadata (tools, files, counts). No prompt text and no code.', vi: '<b>Phiên làm việc của AI</b>: mỗi lần anh mở một chat với AI trong một repo. ACC chỉ giữ metadata (tool, file, số đếm). Không lưu prompt hay code.' },
    'tip.rules_source': { en: '<b>Rules source</b>: how the agent got your rules in this session. <b>MCP</b>: it called <code>get_rules</code> on the ACC MCP server. <b>In repo</b>: only the rule files written in the repo were available. <b>None</b>: no rules reached it.', vi: '<b>Nguồn rules</b>: agent nhận rules bằng cách nào trong phiên này. <b>MCP</b>: đã gọi <code>get_rules</code> trên ACC MCP server. <b>Trong repo</b>: chỉ có các file rule ghi sẵn trong repo. <b>Không</b>: không có rule nào tới agent.' },
    'tip.rules_mcp': { en: '<b>Got rules (MCP)</b>: the agent called <code>get_rules</code> in this session. “estimate” means ACC matched it from MCP server logs by time.', vi: '<b>Got rules (MCP)</b>: agent đã gọi <code>get_rules</code> trong phiên này. “ước lượng” nghĩa là ACC ghép từ log MCP server theo thời gian.' },
    'tip.rules_files': { en: '<b>Rules in repo only</b>: the agent never called <code>get_rules</code>, but always-on rule files exist in the repo, so it had at least those.', vi: '<b>Rules in repo only</b>: agent không gọi <code>get_rules</code>, nhưng repo có sẵn các file rule always-on nên ít nhất nó có những rule đó.' },
    'tip.rules_none': { en: '<b>No rules</b>: no <code>get_rules</code> call and no ACC rule file in the repo. Run <code>acc sync</code> and check MCP.', vi: '<b>No rules</b>: không có lời gọi <code>get_rules</code> và repo không có file rule ACC. Chạy <code>acc sync</code> và kiểm tra MCP.' },
    'tip.locked_edit': { en: '<b>Locked file edited</b>: the agent changed a file ACC marks locked or critical. The file also shows in the Drift tab of that workspace.', vi: '<b>File bị khoá đã bị sửa</b>: agent đã sửa một file ACC đánh dấu locked hoặc critical. File cũng hiện ở tab Drift của workspace đó.' },
    'tip.managed_edit': { en: '<b>Managed file edited</b>: the agent changed a file that ACC generated (not locked). It may drift from the registry.', vi: '<b>File managed bị sửa</b>: agent đã sửa file do ACC sinh ra (không khoá). File có thể lệch khỏi registry.' },
    'tip.inferred_session': { en: '<b>Inferred session</b>: the tool sent no session id, so ACC grouped events by repo, tool and time gap. Counts may be slightly off.', vi: '<b>Phiên suy ra</b>: công cụ không gửi session id nên ACC gom event theo repo, công cụ và khoảng cách thời gian. Số đếm có thể lệch nhẹ.' },
    'tip.hook_health': { en: '<b>Hook health</b>: when ACC last received an event from each AI tool and repo. “Not reporting” means hooks are installed but nothing arrived yet.', vi: '<b>Sức khoẻ hooks</b>: lần gần nhất ACC nhận event từ từng công cụ AI và repo. “Chưa báo” nghĩa là hooks đã cài nhưng chưa có event nào.' },
    'tip.spec_stage': { en: '<b>Stage</b>: where the feature is in the Spec Kit flow, read from files in <code>specs/&lt;feature&gt;/</code>.', vi: '<b>Stage</b>: feature đang ở bước nào trong quy trình Spec Kit, đọc từ file trong <code>specs/&lt;feature&gt;/</code>.' },
    'tip.machine': { en: '<b>Machine</b>: the computer that ran the action. Detected automatically at <code>acc init</code>.', vi: '<b>Machine</b>: máy tính đã chạy thao tác. Tự phát hiện khi chạy <code>acc init</code>.' }
  };
  var DICT = {};
  function gl(k) { var e = GL[k] || DICT[k]; return e ? (e[lang] || e.en) : null; }
  function dict(o) { for (var k in o) DICT[k] = o[k]; }
  function plain(h) { return h.replace(/<[^>]+>/g, ''); }

  /* Tooltip engine: one pattern for the ⓘ icon button and for data-tip on badges/labels. */
  var tipN = 0, tipOpen = null, tipT = null, hideT = null, tipList = [];
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function placeTip(trig, tp) {
    var r = trig.getBoundingClientRect(), w = tp.offsetWidth, h = tp.offsetHeight, m = 8;
    var x = Math.min(Math.max(m, r.left + r.width / 2 - w / 2), window.innerWidth - w - m);
    var y = r.top - h - 6, below = false;
    if (y < m) { y = r.bottom + 6; below = true; }
    tp.style.left = x + 'px'; tp.style.top = y + 'px'; tp.dataset.side = below ? 'bottom' : 'top';
  }
  function showTip(trig, now) {
    clearTimeout(tipT); clearTimeout(hideT);
    var go = function () { if (tipOpen && tipOpen !== trig) hideTip(); trig._tip.classList.add('on'); placeTip(trig, trig._tip); tipOpen = trig; };
    if (now) go(); else tipT = setTimeout(go, 150);
  }
  function hideTip() { clearTimeout(tipT); clearTimeout(hideT); if (tipOpen) { tipOpen._tip.classList.remove('on'); tipOpen = null; } }
  function hideSoon() { clearTimeout(tipT); clearTimeout(hideT); hideT = setTimeout(hideTip, 100); }
  function tips(scope) {
    tipList = tipList.filter(function (o) { if (o.trig.isConnected) return true; if (tipOpen === o.trig) hideTip(); o.tp.remove(); return false; });
    (scope || document).querySelectorAll('[data-tip],[data-tip-raw]').forEach(function (el) {
      var txt = el.hasAttribute('data-tip-raw') ? esc(el.getAttribute('data-tip-raw')) : gl('tip.' + el.getAttribute('data-tip'));
      if (!txt) return;
      var trig = el._trig;
      if (!trig) {
        var id = 'acc-tip-' + (++tipN);
        if (!el.firstChild) {
          el.classList.add('tip-wrap');
          el.innerHTML = '<button type="button" class="tip-i" aria-describedby="' + id + '">' + ic('info') + '</button>';
          trig = el.firstChild;
        } else {
          trig = el; trig.classList.add('tip-t'); trig.setAttribute('aria-describedby', id);
          if (!/^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(trig.tagName) && !trig.hasAttribute('tabindex')) trig.setAttribute('tabindex', '0');
        }
        var tp = document.createElement('div');
        tp.id = id; tp.setAttribute('role', 'tooltip'); tp.className = 'acc-tip';
        document.body.appendChild(tp);
        trig._tip = tp; el._trig = trig; tipList.push({ trig: trig, tp: tp });
        trig.addEventListener('mouseenter', function () { showTip(trig, false); });
        trig.addEventListener('mouseleave', hideSoon);
        tp.addEventListener('mouseenter', function () { clearTimeout(hideT); });
        tp.addEventListener('mouseleave', hideSoon);
        trig.addEventListener('focus', function () { showTip(trig, true); });
        trig.addEventListener('blur', hideTip);
        trig.addEventListener('pointerdown', function (e) { trig._pt = e.pointerType; });
        trig.addEventListener('click', function (e) {
          if (trig._pt === 'mouse' || trig.tagName !== 'BUTTON' && trig._pt !== 'touch') { trig._pt = null; return; }
          trig._pt = null; e.preventDefault(); e.stopPropagation();
          if (tipOpen === trig) hideTip(); else showTip(trig, true);
        });
      }
      trig._tip.innerHTML = txt;
      if (trig.classList.contains('tip-i')) trig.setAttribute('aria-label', t('info') + ': ' + (plain(txt).split(/[:·]/)[0] || ''));
    });
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && tipOpen) { hideTip(); e.stopPropagation(); } }, true);
  document.addEventListener('pointerdown', function (e) { if (tipOpen && !tipOpen.contains(e.target) && !tipOpen._tip.contains(e.target)) hideTip(); }, true);
  window.addEventListener('scroll', hideTip, true);
  window.addEventListener('resize', hideTip);

  /* Fill data-hint / data-t from dictionaries, then (re)build tooltips. Call again after rendering rows with JS. */
  function apply(scope) {
    scope = scope || document;
    scope.querySelectorAll('[data-hint]').forEach(function (el) { var s = gl('hint.' + el.getAttribute('data-hint')); if (s) el.innerHTML = s; });
    scope.querySelectorAll('[data-t]').forEach(function (el) { var k = el.getAttribute('data-t'), s = gl(k) || (T.en[k] ? t(k) : null); if (s) el.innerHTML = s; });
    scope.querySelectorAll('[data-t-ph]').forEach(function (el) { var s = gl(el.getAttribute('data-t-ph')); if (s) el.setAttribute('placeholder', s); });
    scope.querySelectorAll('[data-t-label]').forEach(function (el) { var s = gl(el.getAttribute('data-t-label')); if (s) el.setAttribute('aria-label', s); });
    tips(scope);
  }

  /* ---------- public API ---------- */
  window.ACC = { shell: shell, setCrumbs: setCrumbs, ic: ic, I: I, hydrate: hydrate, t: t, lang: lang, get: LS.get, set: setPref, redact: redactApply, confirm: confirmDialog, confirmMarkup: confirmMarkup, paletteFrame: paletteFrame, openPalette: openPalette, dict: dict, apply: apply, tips: tips, gl: gl };
})();
