/* Generated from docs/design/mockups/shell.js (T, GL, CONFIRM). Do not edit by hand. */
export const T = {
  en: {
    g_monitor: 'Monitor',
    g_registry: 'Registry',
    g_integrate: 'Integrations',
    g_system: 'System',
    overview: 'Overview',
    sessions: 'Agent sessions',
    session: 'Session detail',
    workspaces: 'Workspaces',
    repo: 'Repo detail',
    drift: 'Drift',
    machines: 'Machines',
    activity: 'Activity',
    library: 'Rules & Skills',
    rule: 'Rule detail',
    skill: 'Skill detail',
    prompts: 'Prompts',
    agents: 'Agents',
    versions: 'Versions',
    targets: 'Targets',
    mcp: 'MCP & Hooks',
    speckit: 'Spec Kit',
    workflow: 'Workflow',
    console: 'Agent console',
    search: 'Search',
    settings: 'Settings',
    onboarding: 'Onboarding',
    states: 'UI states',
    search_ph: 'Search rules, skills, workspaces…',
    example: 'Example data',
    example_t: 'All data in this mockup is placeholder',
    local_mode: 'Local mode',
    all_mockups: 'All mockups',
    theme: 'Theme',
    light: 'Light',
    dark: 'Dark',
    system: 'System',
    lang: 'Language',
    redact_on: 'Names hidden. Click to show',
    redact_off: 'Hide workspace, repo and machine names',
    machine: 'Machine',
    machine_note: 'Detected at acc init. Read-only.',
    this_machine: 'this machine',
    manage_machines: 'All machines',
    skip: 'Skip to content',
    cancel: 'Cancel',
    confirm: 'Confirm',
    cli_equiv: 'CLI equivalent',
    copy: 'Copy',
    pal_ph: 'Type a command or search…',
    pal_empty: 'No results',
    pal_hint: '↑↓ to move · Enter to open · Esc to close',
    k_page: 'Pages',
    k_rule: 'Rules',
    k_skill: 'Skills',
    k_prompt: 'Prompts',
    k_agent: 'Agents',
    k_ws: 'Workspaces',
    phase1: 'Phase 1 is read-only here',
    soon: 'soon',
    later: 'Coming later',
    back_ws: 'Back to Workspaces',
    back_lib: 'Back to Rules & Skills',
    back_sessions: 'Back to Agent sessions',
    k_session: 'Sessions',
    info: 'More info',
    pal_drift: 'Workspaces › Drift',
  },
  vi: {
    g_monitor: 'Giám sát',
    g_registry: 'Registry',
    g_integrate: 'Tích hợp',
    g_system: 'Hệ thống',
    overview: 'Tổng quan',
    sessions: 'Phiên làm việc của AI',
    session: 'Chi tiết phiên',
    workspaces: 'Workspace',
    repo: 'Chi tiết repo',
    drift: 'Drift (lệch)',
    machines: 'Máy',
    activity: 'Hoạt động',
    library: 'Rules & Skills',
    rule: 'Chi tiết rule',
    skill: 'Chi tiết skill',
    prompts: 'Prompt',
    agents: 'Agent',
    versions: 'Phiên bản',
    targets: 'Adapter',
    mcp: 'MCP & Hooks',
    speckit: 'Spec Kit',
    workflow: 'Quy trình',
    console: 'Console agent',
    search: 'Tìm kiếm',
    settings: 'Cài đặt',
    onboarding: 'Thiết lập lần đầu',
    states: 'Trạng thái giao diện',
    search_ph: 'Tìm rule, skill, workspace…',
    example: 'Dữ liệu ví dụ',
    example_t: 'Mọi dữ liệu trong mockup này là dữ liệu mẫu',
    local_mode: 'Chế độ cục bộ',
    all_mockups: 'Tất cả mockup',
    theme: 'Giao diện',
    light: 'Sáng',
    dark: 'Tối',
    system: 'Theo hệ thống',
    lang: 'Ngôn ngữ',
    redact_on: 'Đang ẩn tên. Bấm để hiện',
    redact_off: 'Ẩn tên workspace, repo và máy',
    machine: 'Máy',
    machine_note: 'Tự phát hiện khi chạy acc init. Chỉ đọc.',
    this_machine: 'máy này',
    manage_machines: 'Tất cả máy',
    skip: 'Bỏ qua, tới nội dung',
    cancel: 'Huỷ',
    confirm: 'Xác nhận',
    cli_equiv: 'Lệnh CLI tương đương',
    copy: 'Sao chép',
    pal_ph: 'Gõ lệnh hoặc tìm kiếm…',
    pal_empty: 'Không có kết quả',
    pal_hint: '↑↓ di chuyển · Enter mở · Esc đóng',
    k_page: 'Trang',
    k_rule: 'Rule',
    k_skill: 'Skill',
    k_prompt: 'Prompt',
    k_agent: 'Agent',
    k_ws: 'Workspace',
    phase1: 'Phase 1 chỉ xem',
    soon: 'sắp có',
    later: 'Sẽ có sau',
    back_ws: 'Quay lại Workspace',
    back_lib: 'Quay lại Rules & Skills',
    back_sessions: 'Quay lại Phiên làm việc của AI',
    k_session: 'Phiên',
    info: 'Thông tin thêm',
    pal_drift: 'Workspace › Drift',
  },
} as const;

export type ShellKey = keyof (typeof T)['en'];

export const GL: Record<string, { en: string; vi: string }> = {
  'tip.delivery': {
    en: '<b>Delivery</b>: how generated files live in the repo. <b>local</b>: files are written but kept out of git through <code>.git/info/exclude</code>. <b>committed</b>: generated files are committed to the repo.',
    vi: '<b>Delivery</b>: cách file sinh ra nằm trong repo. <b>local</b>: file được ghi nhưng không vào git nhờ <code>.git/info/exclude</code>. <b>committed</b>: file sinh ra được commit vào repo.',
  },
  'tip.delivery_local': {
    en: '<b>local</b>: generated files are written to disk and kept out of git through <code>.git/info/exclude</code>.',
    vi: '<b>local</b>: file sinh ra được ghi vào đĩa và không vào git nhờ <code>.git/info/exclude</code>.',
  },
  'tip.delivery_committed': {
    en: '<b>committed</b>: generated files are committed to the repo, so every clone gets them.',
    vi: '<b>committed</b>: file sinh ra được commit vào repo, mọi bản clone đều có.',
  },
  'tip.content': {
    en: '<b>Content mode</b>: how many rules are written as files. <b>full</b>: all rules as files. <b>hybrid</b>: bootstrap rule, critical rules, MCP config and hooks stay in the repo; the rest comes from ACC MCP. <b>mcp-only</b>: only bootstrap + MCP config; ACC MCP serves everything else.',
    vi: '<b>Content mode</b>: bao nhiêu rule được ghi thành file. <b>full</b>: toàn bộ rule dạng file. <b>hybrid</b>: repo giữ bootstrap rule, rule critical, cấu hình MCP và hooks; phần còn lại lấy qua ACC MCP. <b>mcp-only</b>: chỉ bootstrap + cấu hình MCP; mọi thứ khác do ACC MCP phục vụ.',
  },
  'tip.mode_full': {
    en: '<b>full</b>: every rule is written as a file in the repo.',
    vi: '<b>full</b>: mọi rule được ghi thành file trong repo.',
  },
  'tip.mode_hybrid': {
    en: '<b>hybrid</b>: the repo keeps the bootstrap rule, critical rules, MCP config and hooks. Other rules are served by ACC MCP.',
    vi: '<b>hybrid</b>: repo giữ bootstrap rule, rule critical, cấu hình MCP và hooks. Các rule khác do ACC MCP phục vụ.',
  },
  'tip.mode_mcp': {
    en: '<b>mcp-only</b>: only the bootstrap rule and MCP config are written. ACC MCP serves everything else.',
    vi: '<b>mcp-only</b>: chỉ ghi bootstrap rule và cấu hình MCP. Mọi thứ khác do ACC MCP phục vụ.',
  },
  'tip.rulesver': {
    en: '<b>Rules version</b>: semver of the registry snapshot this repo is pinned to. “1.2.0 → 1.3.0” means an update is being applied.',
    vi: '<b>Rules version</b>: semver của bản snapshot registry mà repo này đang ghim. “1.2.0 → 1.3.0” nghĩa là đang áp dụng bản cập nhật.',
  },
  'tip.rulemode': {
    en: '<b>Rule mode</b>: when a rule is applied. <b>always</b>: every session. <b>glob</b>: when touched paths match the pattern. <b>auto</b>: the agent picks it by its description. <b>manual</b>: only when the user invokes it.',
    vi: '<b>Rule mode</b>: khi nào rule được áp dụng. <b>always</b>: mọi session. <b>glob</b>: khi đường dẫn đang sửa khớp pattern. <b>auto</b>: agent tự chọn dựa trên mô tả. <b>manual</b>: chỉ khi người dùng gọi.',
  },
  'tip.mode_always': {
    en: '<b>always</b>: applied in every session.',
    vi: '<b>always</b>: áp dụng ở mọi session.',
  },
  'tip.mode_glob': {
    en: '<b>glob</b>: applied when the files being touched match the glob pattern.',
    vi: '<b>glob</b>: áp dụng khi file đang sửa khớp glob pattern.',
  },
  'tip.mode_auto': {
    en: '<b>auto</b>: the agent decides from the rule description.',
    vi: '<b>auto</b>: agent tự quyết định dựa trên mô tả của rule.',
  },
  'tip.mode_manual': {
    en: '<b>manual</b>: applied only when the user invokes it.',
    vi: '<b>manual</b>: chỉ áp dụng khi người dùng gọi.',
  },
  'tip.scope': {
    en: '<b>Scope</b>: <b>user</b> applies to you on every project on this machine. <b>workspace</b> applies only inside one repo.',
    vi: '<b>Scope</b>: <b>user</b> áp dụng cho bạn ở mọi project trên máy này. <b>workspace</b> chỉ áp dụng trong một repo.',
  },
  'tip.flags': {
    en: '<b>Flags</b>: <b>locked</b> cannot be edited or overridden locally; drift is restored automatically. <b>critical</b> is always written as a file, even in hybrid and mcp-only.',
    vi: '<b>Flags</b>: <b>locked</b> không thể sửa hay ghi đè ở local; drift được tự khôi phục. <b>critical</b> luôn được ghi thành file, kể cả ở hybrid và mcp-only.',
  },
  'tip.flag_locked': {
    en: '<b>locked</b>: cannot be edited or overridden locally. Drift is restored automatically.',
    vi: '<b>locked</b>: không thể sửa hay ghi đè ở local. Drift được tự khôi phục.',
  },
  'tip.flag_critical': {
    en: '<b>critical</b>: always written as a file in the repo, even in hybrid and mcp-only.',
    vi: '<b>critical</b>: luôn được ghi thành file trong repo, kể cả ở hybrid và mcp-only.',
  },
  'tip.via': {
    en: '<b>Delivered via</b>: <b>file</b> means written into the repo. <b>MCP</b> means the agent fetches it from the ACC MCP server on demand.',
    vi: '<b>Delivered via</b>: <b>file</b> nghĩa là được ghi vào repo. <b>MCP</b> nghĩa là agent lấy từ ACC MCP server khi cần.',
  },
  'tip.via_file': {
    en: '<b>file</b>: written into the repo by sync.',
    vi: '<b>file</b>: được ghi vào repo khi sync.',
  },
  'tip.via_mcp': {
    en: '<b>MCP</b>: not written to the repo. The agent fetches it from the ACC MCP server on demand.',
    vi: '<b>MCP</b>: không ghi vào repo. Agent lấy từ ACC MCP server khi cần.',
  },
  'tip.st_drift': {
    en: '<b>Drift</b>: a generated file on disk no longer matches what ACC rendered (hash differs). The number is how many files differ.',
    vi: '<b>Drift</b>: file sinh ra trên đĩa không còn khớp với bản ACC render (hash khác). Con số là số file bị lệch.',
  },
  'tip.st_synced': {
    en: '<b>Synced</b>: every generated file matches the expected hash.',
    vi: '<b>Synced</b>: mọi file sinh ra đều khớp hash mong đợi.',
  },
  'tip.st_skipped': {
    en: '<b>Skipped</b>: the file is already tracked by git, so ACC leaves it alone (tracked-skipped).',
    vi: '<b>Skipped</b>: file đã được git theo dõi nên ACC không đụng tới (tracked-skipped).',
  },
  'tip.st_disabled': {
    en: '<b>Disabled</b>: turned off for this workspace. ACC stops updating its files; files already on disk stay.',
    vi: '<b>Disabled</b>: đã tắt cho workspace này. ACC ngừng cập nhật file; file đã có trên đĩa vẫn giữ.',
  },
  'tip.st_running': {
    en: '<b>Running</b>: a sync is in progress right now.',
    vi: '<b>Running</b>: đang có một lần sync chạy.',
  },
  'tip.st_error': {
    en: '<b>Error</b>: the last run failed, for example the path was not found. Open the item for details.',
    vi: '<b>Error</b>: lần chạy gần nhất thất bại, ví dụ không tìm thấy đường dẫn. Mở mục để xem chi tiết.',
  },
  'tip.hash_expected': {
    en: '<b>Expected hash</b>: sha256 of the output ACC renders from the registry for this file.',
    vi: '<b>Expected hash</b>: sha256 của nội dung ACC render từ registry cho file này.',
  },
  'tip.hash_actual': {
    en: '<b>Actual hash</b>: sha256 of the file currently on disk. If it differs from the expected hash, the file has drifted.',
    vi: '<b>Actual hash</b>: sha256 của file hiện có trên đĩa. Nếu khác expected hash thì file đã drift.',
  },
  'tip.transport': {
    en: '<b>MCP transport</b>: how the agent talks to the server. <b>stdio</b> starts a local process. <b>http</b> connects to a URL.',
    vi: '<b>MCP transport</b>: cách agent nói chuyện với server. <b>stdio</b> chạy một process cục bộ. <b>http</b> kết nối tới một URL.',
  },
  'tip.transport_stdio': {
    en: '<b>stdio</b>: the agent starts the server as a local process and talks over stdin/stdout.',
    vi: '<b>stdio</b>: agent chạy server như process cục bộ và giao tiếp qua stdin/stdout.',
  },
  'tip.transport_http': {
    en: '<b>http</b>: the agent connects to the server at a URL.',
    vi: '<b>http</b>: agent kết nối tới server qua một URL.',
  },
  'tip.hooks': {
    en: '<b>Hook events</b>: moments in an agent session where ACC runs a small command, for example to check or restore files.',
    vi: '<b>Hook events</b>: các thời điểm trong session agent mà ACC chạy một lệnh nhỏ, ví dụ để kiểm tra hoặc khôi phục file.',
  },
  'tip.hook_sessionStart': {
    en: '<b>sessionStart</b>: runs when an agent session opens. ACC checks hashes and restores locked and critical files.',
    vi: '<b>sessionStart</b>: chạy khi một session agent mở. ACC kiểm tra hash và khôi phục file locked, critical.',
  },
  'tip.hook_postToolUse': {
    en: '<b>postToolUse</b>: runs after the agent uses a tool, such as editing a file. ACC records any drift it caused.',
    vi: '<b>postToolUse</b>: chạy sau khi agent dùng một tool, ví dụ sửa file. ACC ghi nhận drift do thao tác đó gây ra.',
  },
  'tip.hook_preToolUse': {
    en: '<b>preToolUse</b>: runs before the agent uses a tool. Can warn or block a change to a locked file.',
    vi: '<b>preToolUse</b>: chạy trước khi agent dùng một tool. Có thể cảnh báo hoặc chặn việc sửa file locked.',
  },
  'tip.hook_stop': {
    en: '<b>stop</b>: runs when the agent finishes its turn. ACC does a final drift check.',
    vi: '<b>stop</b>: chạy khi agent kết thúc lượt làm việc. ACC kiểm tra drift lần cuối.',
  },
  'tip.adapter': {
    en: '<b>Adapter</b>: the generator for one AI tool (Cursor, Kiro, AGENTS.md…). It turns registry content into that tool’s files.',
    vi: '<b>Adapter</b>: bộ sinh file cho một công cụ AI (Cursor, Kiro, AGENTS.md…). Nó biến nội dung registry thành file của công cụ đó.',
  },
  'tip.adapters_count': {
    en: '<b>Adapters</b>: enabled adapters out of all available ones for this repo. Hover the icons to see which.',
    vi: '<b>Adapters</b>: số adapter đang bật trên tổng số adapter khả dụng cho repo này. Rê chuột lên icon để xem cụ thể.',
  },
  'tip.last_sync': {
    en: '<b>Last sync</b>: when ACC last wrote or verified this repo’s generated files, and on which machine.',
    vi: '<b>Last sync</b>: lần gần nhất ACC ghi hoặc xác minh file sinh của repo này, và trên máy nào.',
  },
  'tip.sessions': {
    en: '<b>Agent sessions</b>: each time you open a chat with an AI tool in a repo. ACC keeps only metadata (tools, files, counts). No prompt text and no code.',
    vi: '<b>Phiên làm việc của AI</b>: mỗi lần anh mở một chat với AI trong một repo. ACC chỉ giữ metadata (tool, file, số đếm). Không lưu prompt hay code.',
  },
  'tip.rules_source': {
    en: '<b>Rules source</b>: how the agent got your rules in this session. <b>MCP</b>: it called <code>get_rules</code> on the ACC MCP server. <b>In repo</b>: only the rule files written in the repo were available. <b>None</b>: no rules reached it.',
    vi: '<b>Nguồn rules</b>: agent nhận rules bằng cách nào trong phiên này. <b>MCP</b>: đã gọi <code>get_rules</code> trên ACC MCP server. <b>Trong repo</b>: chỉ có các file rule ghi sẵn trong repo. <b>Không</b>: không có rule nào tới agent.',
  },
  'tip.rules_mcp': {
    en: '<b>Got rules (MCP)</b>: the agent called <code>get_rules</code> in this session. “estimate” means ACC matched it from MCP server logs by time.',
    vi: '<b>Got rules (MCP)</b>: agent đã gọi <code>get_rules</code> trong phiên này. “ước lượng” nghĩa là ACC ghép từ log MCP server theo thời gian.',
  },
  'tip.rules_files': {
    en: '<b>Rules in repo only</b>: the agent never called <code>get_rules</code>, but always-on rule files exist in the repo, so it had at least those.',
    vi: '<b>Rules in repo only</b>: agent không gọi <code>get_rules</code>, nhưng repo có sẵn các file rule always-on nên ít nhất nó có những rule đó.',
  },
  'tip.rules_none': {
    en: '<b>No rules</b>: no <code>get_rules</code> call and no ACC rule file in the repo. Run <code>acc sync</code> and check MCP.',
    vi: '<b>No rules</b>: không có lời gọi <code>get_rules</code> và repo không có file rule ACC. Chạy <code>acc sync</code> và kiểm tra MCP.',
  },
  'tip.locked_edit': {
    en: '<b>Locked file edited</b>: the agent changed a file ACC marks locked or critical. The file also shows in the Drift tab of that workspace.',
    vi: '<b>File bị khoá đã bị sửa</b>: agent đã sửa một file ACC đánh dấu locked hoặc critical. File cũng hiện ở tab Drift của workspace đó.',
  },
  'tip.managed_edit': {
    en: '<b>Managed file edited</b>: the agent changed a file that ACC generated (not locked). It may drift from the registry.',
    vi: '<b>File managed bị sửa</b>: agent đã sửa file do ACC sinh ra (không khoá). File có thể lệch khỏi registry.',
  },
  'tip.from_git': {
    en: '<b>From git</b>: no editor hook reported this file. ACC read it back from git (commits and uncommitted changes in the repo and its worktrees during the session). Other agents working at the same time can show up here too.',
    vi: '<b>Từ git</b>: không hook editor nào báo file này. ACC đọc lại từ git (commit và thay đổi chưa commit trong repo và các worktree trong lúc phiên chạy). Agent khác chạy cùng lúc cũng có thể hiện ở đây.',
  },
  'tip.inferred_session': {
    en: '<b>Inferred session</b>: the tool sent no session id, so ACC grouped events by repo, tool and time gap. Counts may be slightly off.',
    vi: '<b>Phiên suy ra</b>: công cụ không gửi session id nên ACC gom event theo repo, công cụ và khoảng cách thời gian. Số đếm có thể lệch nhẹ.',
  },
  'tip.hook_health': {
    en: '<b>Hook health</b>: when ACC last received an event from each AI tool and repo. “Not reporting” means hooks are installed but nothing arrived yet.',
    vi: '<b>Sức khoẻ hooks</b>: lần gần nhất ACC nhận event từ từng công cụ AI và repo. “Chưa báo” nghĩa là hooks đã cài nhưng chưa có event nào.',
  },
  'tip.spec_stage': {
    en: '<b>Stage</b>: where the feature is in the Spec Kit flow, read from files in <code>specs/&lt;feature&gt;/</code>.',
    vi: '<b>Stage</b>: feature đang ở bước nào trong quy trình Spec Kit, đọc từ file trong <code>specs/&lt;feature&gt;/</code>.',
  },
  'tip.machine': {
    en: '<b>Machine</b>: the computer that ran the action. Detected automatically at <code>acc init</code>.',
    vi: '<b>Machine</b>: máy tính đã chạy thao tác. Tự phát hiện khi chạy <code>acc init</code>.',
  },
};

/*
 * Confirm dialog copy. Placeholders are filled at render time from real data (see `fillConfirm` in components/acc/confirm.tsx):
 *   {name}               the value, or nothing when it is unknown
 *   {name|fallback}      the value, or the fallback text when it is unknown
 *   {name: with % |fb}   when known, the text with % replaced by the value (the fallback otherwise), so a sentence
 *                        can drop a whole clause instead of printing an empty value.
 * Names: repo, machine, rules (rules@<version>), preset, presetVersion, files, workspaces, adapters, n.
 */
export const CONFIRM = {
  restore: {
    en: [
      'Restore {files|files} from source?',
      'The hand edits in {repo|this workspace} will be overwritten with the files generated from {rules|the registry rules}. Review the diff first. This cannot be undone from the UI.',
      'Restore from source',
    ],
    vi: [
      'Khôi phục {files|các file} từ nguồn?',
      'Các chỉnh sửa tay trong {repo|workspace này} sẽ bị ghi đè bằng file sinh từ {rules|rules trong registry}. Hãy xem diff trước. Không hoàn tác được từ giao diện.',
      'Khôi phục từ nguồn',
    ],
    cli: 'acc sync {repo|<workspace>} --force',
    danger: true,
  },
  syncAll: {
    en: [
      'Sync {workspaces|all workspaces}?',
      'Runs sync for every registered workspace{machine: on %}{rules: at %}. Files tracked by git are left alone (tracked-skipped). Drifted files are reported, not overwritten.',
      'Sync all',
    ],
    vi: [
      'Đồng bộ {workspaces|tất cả workspace}?',
      'Chạy sync cho mọi workspace đã đăng ký{machine: trên %}{rules: ở %}. File đã được git theo dõi sẽ không bị đụng tới (tracked-skipped). File drift chỉ được báo cáo, không bị ghi đè.',
      'Đồng bộ tất cả',
    ],
    cli: 'acc sync --all',
    danger: false,
  },
  syncRepo: {
    en: [
      'Sync {repo|this workspace}?',
      'Writes generated files for the enabled adapters{adapters: (%)}. Run the dry run first to see the file list.',
      'Sync repo',
    ],
    vi: [
      'Đồng bộ {repo|workspace này}?',
      'Ghi các file sinh cho adapter đang bật{adapters: (%)}. Nên chạy dry run trước để xem danh sách file.',
      'Đồng bộ repo',
    ],
    cli: 'acc sync {repo|<workspace>}',
    danger: false,
  },
  disableRepo: {
    en: [
      'Disable {repo|this workspace}?',
      'ACC stops syncing this repo. The files ACC wrote stay on disk and sessions are still recorded. You can enable it again at any time.',
      'Disable',
    ],
    vi: [
      'Tắt {repo|workspace này}?',
      'ACC ngừng đồng bộ repo này. Các file ACC đã ghi vẫn ở trên đĩa và phiên vẫn được ghi lại. Bạn có thể bật lại bất cứ lúc nào.',
      'Tắt',
    ],
    cli: 'acc workspace disable {repo|<workspace>}',
    danger: false,
  },
  enableRepo: {
    en: ['Enable {repo|this workspace}?', 'ACC syncs this repo again. Run Sync afterwards to bring its files up to date.', 'Enable'],
    vi: ['Bật lại {repo|workspace này}?', 'ACC đồng bộ lại repo này. Sau đó bấm Sync để cập nhật các file.', 'Bật lại'],
    cli: 'acc workspace enable {repo|<workspace>}',
    danger: false,
  },
  deleteRepo: {
    en: [
      'Delete {repo|this workspace}?',
      'ACC removes the files it wrote into the repo (your own edits stay), takes the repo out of its hooks, and hides its sessions, memories and history. They are deleted for good after 30 days; until then acc workspace undelete brings them back.',
      'Delete workspace',
    ],
    vi: [
      'Xoá {repo|workspace này}?',
      'ACC xoá các file nó đã ghi vào repo (phần bạn tự sửa được giữ lại), gỡ repo khỏi hook, và ẩn phiên, memory, lịch sử của repo. Sau 30 ngày dữ liệu bị xoá hẳn; trước đó lệnh acc workspace undelete khôi phục được.',
      'Xoá workspace',
    ],
    cli: 'acc workspace delete {repo|<workspace>} --yes',
    danger: true,
  },
  disableTarget: {
    en: [
      'Disable this adapter?',
      'ACC stops updating its generated files in this workspace. Files already on disk stay where they are. You can enable it again at any time.',
      'Disable adapter',
    ],
    vi: [
      'Tắt adapter này?',
      'ACC ngừng cập nhật các file đã sinh của adapter trong workspace này. File đã có trên đĩa vẫn giữ nguyên. Có thể bật lại bất cứ lúc nào.',
      'Tắt adapter',
    ],
    cli: 'acc target disable <adapter>{repo: --workspace %}',
    danger: false,
  },
  speckitUpdate: {
    en: [
      'Update{preset: preset %| the preset}{presetVersion: to %}?',
      'Re-applies the preset in {workspaces|every workspace that uses it}. Files owned by Spec Kit (.specify/, command files) are rewritten by Spec Kit itself; ACC only records the new version.',
      'Update preset',
    ],
    vi: [
      'Cập nhật{preset: preset %| preset}{presetVersion: lên %}?',
      'Áp dụng lại preset cho {workspaces|mọi workspace đang dùng nó}. File do Spec Kit quản lý (.specify/, file lệnh) do chính Spec Kit ghi lại; ACC chỉ ghi nhận phiên bản mới.',
      'Cập nhật preset',
    ],
    cli: 'acc speckit preset update{preset: %}',
    danger: false,
  },
  installHooks: {
    en: [
      'Install session hooks?',
      'Adds small telemetry hooks for Cursor and Kiro in every registered repo (per repo, or user scope when the repo already commits its own hook file). Claude Code and Codex stay off. Hooks never block your agent. They record prompts, replies and code changes on this machine only, with secrets redacted; turn it off per repo in Settings › Privacy.',
      'Install hooks',
    ],
    vi: [
      'Cài hooks theo dõi phiên?',
      'Thêm hook telemetry nhỏ cho Cursor và Kiro ở mọi repo đã đăng ký (theo từng repo, hoặc cấp máy khi repo đã commit file hook riêng). Claude Code và Codex vẫn tắt. Hook không bao giờ chặn agent. Hook ghi prompt, câu trả lời và thay đổi code chỉ trên máy này, đã che secret; tắt theo từng repo ở Cài đặt › Riêng tư.',
      'Cài hooks',
    ],
    cli: 'acc hooks install --all',
    danger: false,
  },
  removeAdapter: {
    en: ['Remove this adapter?', 'Removes the adapter from the registry config. Generated files are not deleted from your repos.', 'Remove adapter'],
    vi: ['Gỡ adapter này?', 'Gỡ adapter khỏi cấu hình registry. File đã sinh trong repo không bị xoá.', 'Gỡ adapter'],
    cli: 'acc target remove <id>',
    danger: true,
  },
} as const;

export type ConfirmKey = keyof typeof CONFIRM;
