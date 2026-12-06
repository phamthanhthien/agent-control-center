# Agent Control Center (ACC) — Spec Phase 1: Dùng hằng ngày được thật + theo dõi phiên agent

> Trạng thái: Draft v0.2 · 26/11/2026 (nội dung phiên, A5 thay mới) · Owner: Thiên
> Phạm vi đã được anh duyệt (25/11/2026): (1) theo dõi phiên agent qua hooks, (2) trang Workflow cho Spec Kit, (3) dogfood 1–2 tuần trên `shop-web`, `shop-web-global`, `admin-portal` và chính `agent-control-center` (27/11: bỏ `infra-tools`, không phải repo chính; thêm `admin-portal`, xem §16.2 c). Phần "dashboard dễ dùng" (nhãn dễ hiểu, thẻ Next steps, checklist bắt đầu) **đã được anh hoãn ngày 25/11**, không thuộc Phase 1.
> Dựa trên: `docs/spec-phase0.md` v0.5 (§7 adapter, §9.3 chống sửa tay, §13 DB, §14 canonical events). Phase 1 **kéo phần telemetry từ "Phase 2" của spec Phase 0 lên**, chỉ chạy local.
> Effort: 1 người + Kiro làm UI. ~12 ngày code + 1–2 tuần dogfood (§17).
> Mọi thông tin về hook ở §4–§5 được kiểm chứng từ docs chính thức ngày 25/11/2026. Chỗ nào docs không ghi rõ được đánh dấu **[chưa kiểm chứng]**; spec không tự đặt tên field.

---

## Trạng thái triển khai

- [x] M0 Sửa lỗi render hooks của Phase 0 (§6): **làm trước mọi thứ, chặn dogfood**
- [x] M1 Event model chuẩn hoá + hot path `acc-hook` (spool) (benchmark đã vào CI; trên Mac của anh p95 ≈ 66 ms với baseline `node -e 0` p95 ≈ 40 ms, overhead p50 ≈ 15 ms, xem lại mốc 50 ms ở M8)
- [x] M2 Bảng `agent_sessions`, `agent_events`, `agent_session_files`, `mcp_calls`, `hook_health`, `spec_features` + ingest/prune
- [x] M3 `acc hooks install/uninstall/status/probe` cho 4 adapter
- [x] M4 MCP: ghi `mcp_calls`, nối `get_rules` với phiên, tool `workflow_status`
- [x] M5 CLI `acc sessions`, `acc workflow status`
- [x] M6 Parser Spec Kit `specs/*` → stage
- [x] M7 Web: Agent sessions (list + detail), Workflow (chờ anh duyệt mockup `sessions.html`/`session-detail.html`)
- [ ] M8 Dogfood 3 repo, sửa chỗ vướng (việc của anh trên máy thật, §16). Đã chạy từ 27/11; số đo từ DB ngày 06/12 nằm trong `docs/dogfood-log.md`. Còn lại: đếm tay phiên, xem 19 dòng nghi secret, quyết định mốc 50 ms cho Kiro `PostToolUse` (p95 60 ms).

## 0. Tóm tắt

1. **Mục tiêu Phase 1:** anh mở ACC mỗi ngày và trả lời được 2 câu: *"AI của tôi có đang theo đúng chuẩn không, nếu không thì bấm gì?"* và *"Các agent vừa làm gì trong repo của tôi?"*.
2. **Theo dõi phiên agent bằng hooks chính thức** của Cursor, Kiro, Claude Code (và Codex, vì Codex cũng có hooks). Hook chỉ gọi một script Node nhỏ, ghi metadata và (từ 26/11, §8.5) **nội dung phiên đã che secret** vào file spool riêng, luôn exit 0. Nội dung không bao giờ rời máy.
3. **Không tool nào cho token/cost một cách thống nhất qua hooks** (§5.3). Anh đã chốt (A12): **Phase 1 không hiện token hay chi phí**, không lưu số token. Chỉ giữ "context đỉnh %" của Cursor (`preCompact`) như một chỉ số phụ, không phải số token.
4. **Biết agent có lấy rules không:** cả 4 tool đều đưa MCP tool call vào hook (tên dạng `MCP:<tool>` + `mcp_server_name`, `mcp__acc__get_rules`, `mcp_acc_get_rules`), nên nối được `get_rules` với đúng phiên. Claude Code còn có `InstructionsLoaded` cho biết file rule nào được nạp.
5. **Lỗi Phase 0 phát hiện khi kiểm chứng:** hooks đang render sai format cho Kiro, Claude Code, Codex, và merge `.cursor/hooks.json` theo kiểu **ghi đè** mảng hook của anh (§6). Phải sửa trước khi dogfood, nhất là `shop-web` đang có hook riêng.
6. **Trang mới:** Agent sessions (danh sách + chi tiết theo dòng thời gian) và Workflow (stage từng feature Spec Kit). Kiro cần vẽ thêm mockup `sessions.html` và `session-detail.html` (§14.4).

---

## 1. Mục tiêu và không làm

### 1.1 Mục tiêu
- G1. Ghi lại **mọi phiên agent** của Cursor (IDE + CLI), Kiro (IDE + CLI), Claude Code, Codex trên máy anh, gom theo repo đã đăng ký.
- G2. Mỗi phiên có: bắt đầu/kết thúc, tool, chế độ, model (khi tool có gửi), các tool call (tên, nhóm, thời gian, lỗi), file bị sửa (đường dẫn, số dòng khi có), có gọi `acc.get_rules` không, có sửa file bị khoá (`locked`/`critical`) không.
- G3. Trang Workflow: mỗi feature trong `specs/*` đang ở stage nào, bao nhiêu task xong, phiên agent nào đã đụng vào.
- G4. Hook **không bao giờ làm chậm hay chặn agent**: mục tiêu p95 < 50 ms trên macOS, luôn fail-open.
- G5. Dogfood 1–2 tuần trên 3 repo thật, có số liệu để quyết định Phase 2.

### 1.2 Không làm (Phase 1)
- Chạy agent từ dashboard (Agent console vẫn chỉ là mockup).
- Team Center, gửi dữ liệu ra khỏi máy (Phase 2).
- MCP qua HTTP.
- Soạn/sửa rules trên UI.
- Đọc DB nội bộ của Cursor/Kiro hay log riêng của tool. Chỉ dùng hook có trong docs. Từ 26/11 được đọc `transcript_path` của Claude Code/Codex **sau lượt**, ở bước ingest, để lấy câu trả lời khi hook không mang text (§8.5).
- Gửi nội dung phiên ra khỏi máy. Team Center (Phase 2) phải loại `~/.acc/content/` và bảng `agent_content` khỏi mọi đồng bộ.
- Hook chặn hành động (permission hooks). Phase 1 **chỉ quan sát**. Ngoại lệ duy nhất là `beforeSubmitPrompt` của Cursor (cần để lấy prompt): luôn exit 0 và in `{"continue":true}`.
- Token/cost cho mọi tool (không có nguồn chung, §5.3).
- **Dashboard dễ hiểu** (nhãn bằng lời thường, thẻ "Next steps" ở đầu Overview, checklist bắt đầu tự tick): *deferred by owner 25/11*, để sau. Spec Phase 1 không phụ thuộc phần này.

---

## 2. Quyết định

### 2.1 Anh Thiên đã chốt
| # | Quyết định | Nguồn |
|---|---|---|
| A1 | Giữ hướng **công cụ cho cả team**, nhưng Phase 1 cho anh dùng một mình trước, rồi mới mời 4 bạn | Trao đổi 25/11 |
| A2 | Phase 1 gồm: theo dõi phiên agent, trang Workflow Spec Kit, dogfood 3 repo (ban đầu có cả "dashboard dễ dùng", đã hoãn theo A10) | Anh trả lời "đồng ý" |
| A3 | Trang theo dõi phiên agent làm **trước** Team Center. Team Center là Phase 2 | Như trên |
| A4 | Ngoài phạm vi: chạy agent từ dashboard, Team Center, MCP HTTP, soạn rules trên UI | Như trên |
| A5 | ~~Không lưu prompt hay code~~ **Thay mới 26/11/2026:** ACC ghi **nội dung đầy đủ của phiên** (prompt, câu trả lời và suy nghĩ của agent khi tool cho, input/output của tool, thay đổi code). Mặc định **bật** cho cả 3 repo; công tắc tắt/bật theo từng workspace (`acc content on|off`, và toggle ở Settings › Privacy). Secret được che **trước khi ghi**, kể cả vào spool; nội dung `.env*`, `~/.ssh`, `~/.aws` không bao giờ được lưu. Lưu ở `~/.acc/content/` dạng NDJSON nén gzip, giữ **30 ngày**; metadata vẫn 180 ngày (A13). Nội dung **không bao giờ rời máy**; không mã hoá thêm (FileVault đã bật); `acc db backup` không chép nội dung trừ khi có `--with-content`. Chi tiết ở §8.5 | Anh Thiên chốt 26/11/2026 |
| A6 | Phần dựng lại UI giao cho **Kiro CLI**; bám mockup `docs/design/`; palette Thủy/Kim, không màu Thổ; EN/VI; redact names; theme theo OS | Trao đổi 25/11 |
| A7 | Nhãn dễ hiểu: Drift → "Edited by hand"/"File bị sửa tay"; Hybrid → "Lean"/"Gọn"; Full → "Complete"/"Đầy đủ"; Registry → "Rules & Skills library"/"Thư viện rules & skills"; Target/Adapter → "AI tools"/"Công cụ AI". Chỉ đổi chữ trên UI, giữ tên trong CLI/config. **Hoãn cùng A10**, giữ lại để dùng khi làm tiếp | Như trên |
| A8 | Drift là tab trong Workspaces; trang chi tiết chỉ mở bằng drill-down | Phase 0 |
| A9 | Không dùng Cursor cloud agent để phát triển ACC; việc code chạy bằng Kiro CLI trên máy anh hoặc trên box | Trao đổi 25/11 |
| A10 | **Hoãn "Dashboard dễ hiểu"** (nhãn bằng lời thường, thẻ Next steps, checklist bắt đầu): hiện tại không cần, bỏ khỏi Phase 1 | Góp ý của anh về spec, 25/11 |
| A11 | **Cài hook theo từng repo** (scope `workspace`) là mặc định. Repo nào có file hook của một tool đã commit vào git thì ACC **không đụng** file đó, mà cài ở **cấp máy** (scope `user`) cho riêng tool đó, và ingest chỉ giữ event từ repo đã đăng ký (§10.1) | Anh chọn theo đề xuất, 25/11 |
| A12 | **Không hiện token/chi phí trong Phase 1**, không lưu số token (§5.3). Token cho Claude (OTel) để Phase 2 nếu cần | Anh trả lời, 25/11 |
| A13 | **Giữ dữ liệu 180 ngày** cho mọi bảng telemetry (event, phiên, file của phiên, `mcp_calls`) (§8.3) | Anh trả lời, 25/11 |

### 2.2 Đề xuất mặc định còn chờ anh xác nhận (§19.1)
| # | Vấn đề | Đề xuất |
|---|---|---|
| P3 | Lưu gì về shell command | Chỉ tên chương trình + subcommand trong allowlist (`git commit`, `pnpm test`), không lưu tham số |
| P5 | Claude Code, Codex | Vẫn tắt mặc định (T3 Phase 0). Dogfood bật Cursor + Kiro; Claude/Codex chỉ bật nếu anh dùng thật |

---

## 3. User stories

Viết bằng tiếng Anh đơn giản để dùng thẳng làm acceptance criteria.

- **US1 — Daily glance.** As Thiên, I open *Agent sessions* in the morning and filter "Locked file edited" or "No rules". If an agent edited a locked rule file yesterday, that session is at the top and I can open it.
- **US2 — What did the agent do?** As Thiên, I open *Agent sessions*, pick yesterday's Kiro session in `admin-portal`, and see a timeline: when it started, which tools it called, which files it changed, when it stopped. Opening a turn shows the prompt, the agent's reply, each tool call with its input and output, and the code changes as a diff (content is on by default and can be turned off per repo).
- **US3 — Did it follow our rules?** As Thiên, every session shows one clear badge: "Got rules (MCP)", "Rules in repo only", or "No rules". I can filter the sessions that got no rules.
- **US4 — Locked files.** As Thiên, when an agent edits a file that ACC manages as locked or critical, the session is flagged and the file shows up in the Drift tab of that workspace.
- **US5 — Spec Kit progress.** As Thiên, I open *Workflow* for `shop-web` and see that feature `005-…` is at "Implement, 12/20 tasks done", and which sessions worked on it.
- **US6 — Never slows me down.** As a developer, I never notice the hooks. If ACC is broken, deleted, or the DB is locked, my agent still runs normally.
- **US7 — Easy setup.** As a new teammate (later), I run `acc hooks install`, open one chat, and `acc hooks status` shows "Hooks working" for that AI tool.
- **US8 — Is tracking working?** As Thiên, `acc hooks status` and the dashboard tell me, per AI tool and repo, when the last event arrived and what I must do (for example "Codex: trust hooks in /hooks").

---

## 4. Hook systems đã kiểm chứng (25/11/2026)

> Bản sao thô của docs lưu ở `research/` cạnh spec này (không commit). "Field ACC dùng" chỉ liệt kê field có trong docs.

### 4.1 Cursor (IDE + CLI)
Nguồn: https://cursor.com/docs/agent/hooks (trang không ghi ngày; đọc 25/11/2026), https://cursor.com/docs/reference/third-party-hooks, https://cursor.com/docs/cli/changelog (mới nhất v2026.11.19).
- **File:** project `.cursor/hooks.json` (chạy từ project root, chỉ khi workspace được trust), user `~/.cursor/hooks.json` (chạy từ `~/.cursor/`), thêm Enterprise/Team/MDM. **Mọi nguồn đều chạy**, không nguồn nào thay nguồn nào.
- **Format:** `{ "version": 1, "hooks": { "<event>": [{ "command", "type"?, "timeout"?, "matcher"?, "failClosed"?, "loop_limit"? }] } }`. `version` là **bắt buộc**.
- **Event agent:** `sessionStart`, `sessionEnd`, `preToolUse`, `postToolUse`, `postToolUseFailure`, `subagentStart`, `subagentStop`, `beforeShellExecution`, `afterShellExecution`, `beforeMCPExecution`, `afterMCPExecution`, `beforeReadFile`, `afterFileEdit`, `beforeSubmitPrompt`, `preCompact`, `stop`, `afterAgentResponse`, `afterAgentThought`. Tab: `beforeTabFileRead`, `afterTabFileEdit`. App: `workspaceOpen`.
- **Field chung mọi event:** `conversation_id`, `generation_id` (đổi theo mỗi tin nhắn user), `model`, `model_id`?, `model_params`?, `hook_event_name`, `cursor_version`, `workspace_roots[]`, `user_email`, `transcript_path`.
- **Field riêng ACC dùng:**
  - `sessionStart`: `session_id` (= `conversation_id`), `is_background_agent`, `composer_mode` (`agent|ask|edit`). Output `{ env, additional_context }`. Fire-and-forget.
  - `sessionEnd`: `session_id`, `reason` (`completed|aborted|error|window_close|user_close`), `duration_ms`, `is_background_agent`, `final_status`, `error_message`?.
  - `postToolUse`: `tool_name` (`Shell`, `Read`, `Write`, `Grep`, `Delete`, `Task`, `MCP:<tool>`), `tool_input`, `tool_output`, `tool_use_id`, `cwd`, `duration`.
  - `postToolUseFailure`: `tool_name`, `tool_use_id`, `error_message`, `failure_type` (`error|timeout|permission_denied`), `duration`, `is_interrupt`.
  - `afterMCPExecution`: `tool_name`, `tool_input`, `mcp_server_name`, `mcp_server_url`? (HTTP), `result_json`, `duration`.
  - `afterFileEdit`: `file_path` (tuyệt đối), `edits[{ old_string, new_string }]`.
  - `subagentStop`: `subagent_type`, `status`, `duration_ms`, `message_count`, `tool_call_count`, `modified_files[]`, `task`, `summary`.
  - `stop`: `status` (`completed|aborted|error`), `loop_count`.
  - `preCompact`: `trigger`, `context_usage_percent`, `context_tokens`, `context_window_size`, `message_count`.
- **Exit code:** 0 = dùng JSON output; 2 = chặn; mã khác = fail-open. **Với permission hooks** (`beforeShellExecution`, `beforeMCPExecution`, `beforeReadFile`, `beforeTabFileRead`, `subagentStart`, `preToolUse`) JSON sai **sẽ chặn** hành động → ACC không đăng ký các hook này.
- **Windows:** desktop chạy lệnh hook qua **PowerShell**, JSON đi vào stdin.
- **Env:** `CURSOR_PROJECT_DIR`, `CURSOR_VERSION`, `CURSOR_TRANSCRIPT_PATH`, `CLAUDE_PROJECT_DIR`… `env` trả từ `sessionStart` được truyền cho các hook sau trong phiên.
- **Cursor CLI:** có chạy hooks (changelog tháng 1/2026; v2026.10.17 cho post-tool hooks chạy cả với subagent). Nhân viên Cursor trả lời trên forum ngày 11/11/2026: chế độ headless `agent -p` **chưa chạy** `stop`, `beforeSubmitPrompt`, `afterAgentResponse`; có báo lỗi CLI 2026.11.05 trên macOS không đọc `~/.cursor/hooks.json` (đang điều tra, project hook vẫn chạy). Kiểm tra ngày 01/12/2026 trên `cursor-agent` 2026.12.01 (macOS): file cấp user đã được đọc, `sessionStart` và `afterAgentThought` chạy trong một thư mục không có `.cursor/`.
- **Chạy cả hook của Claude Code (quan trọng):** khi bật "Include Third-Party Plugins, Skills, and Other Configs" (**mặc định bật**), Cursor chạy hook trong `.claude/settings.local.json`, `.claude/settings.json`, `~/.claude/settings.json` và map `SessionStart→sessionStart`, `PostToolUse→postToolUse`, `Stop→stop`… → repo bật cả adapter `cursor` lẫn `claude-code` sẽ **bắn event hai lần** trong Cursor (§9.5).
- **Token/cost:** không có trong payload. Chỉ có `preCompact.context_tokens/context_window_size` và `model`.

### 4.2 Kiro (IDE 1.x + CLI V3)
Nguồn: https://kiro.dev/docs/hooks/ (cập nhật 15/11/2026), https://kiro.dev/docs/hooks/types/, https://kiro.dev/docs/hooks/actions/ (cập nhật 10/10/2026), https://kiro.dev/docs/ide/whats-new-v1/hooks/, https://kiro.dev/docs/cli/v3/hooks-migration/.
- **File:** `.kiro/hooks/*.json` (IDE + CLI V3); global `~/.kiro/hooks/` (**docs chỉ ghi cho CLI V3**; IDE có đọc không: **[chưa kiểm chứng]**). CLI còn có profile hooks trong agent config.
- **Format v1:** `{ "version": "v1", "hooks": [{ "name", "description"?, "trigger", "matcher"?, "action": { "type": "command"|"agent", "command"|"prompt" }, "timeout"?, "enabled"? }] }`. `trigger` viết **PascalCase**.
- **Trigger:** `SessionStart`, `Stop`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostFileCreate`, `PostFileSave`, `PostFileDelete`, `PreTaskExec`, `PostTaskExec`, `PreCompact`/`PostCompact` (IDE 1.4.121+, CLI 3.1.0+), `PermissionRequest` (IDE 1.4.236+, CLI 3.4.0+). **Chỉ CLI V3:** `SessionEnd`, `SubagentStop`. Alias cũ của SessionStart: `agentSpawn`/`AgentSpawn`.
- **Payload (stdin JSON):** ví dụ trong docs (CLI): `hook_event_name`, `cwd`, `session_id`; tool hooks thêm `tool_name`, `tool_input`; PostToolUse thêm `tool_response`; SubagentStop thêm `agent_id`, `agent_name`, `last_assistant_message`. MCP tool có tên `mcp_<server>_<tool>` (vd `mcp_acc_get_rules`). Prompt Submit có `prompt` (CLI) và env `USER_PROMPT`.
  - **[chưa kiểm chứng]:** IDE có gửi `session_id` không; tên field đường dẫn của `PostFile*` (docs chỉ ghi "receives the saved file path and session context via STDIN" và template `{{filePath}}`); payload của `PreTaskExec/PostTaskExec`; có `model` không.
- **Exit code / stdout:** exit 0 thì **stdout được đưa vào context agent** với `SessionStart`, `UserPromptSubmit` (và PreCompact ở CLI). Exit 2 chặn `PreToolUse`, `PreTaskExec`. Trang Actions còn ghi ở IDE mã khác 0 cũng chặn Pre Tool Use / Prompt Submit → **ACC luôn exit 0 và không in gì**.
- File triggers chỉ bắn khi **agent** sửa file, không bắn khi người sửa.
- Timeout mặc định 60 s (IDE) / 30 s (CLI).
- **Token/credit:** không có trong hooks; credit chỉ xem được ở trang tài khoản/Enterprise.

### 4.3 Claude Code
Nguồn: https://code.claude.com/docs/en/hooks (tài liệu nhắc tới tận v2.1.295), https://code.claude.com/docs/en/monitoring-usage, https://code.claude.com/docs/en/statusline.
- **File:** `~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json`, managed, plugin, frontmatter skill/subagent.
- **Format 3 tầng:** `{ "hooks": { "<Event>": [{ "matcher"?, "hooks": [{ "type": "command", "command", "args"?, "async"?, "timeout"?, "shell"?, "onFailure"? }] }] } }`. `args` = exec form, không qua shell (tốt cho Windows).
- **Event:** `SessionStart`, `Setup`, `InstructionsLoaded`, `UserPromptSubmit`, `UserPromptExpansion`, `PreToolUse`, `PermissionRequest`, `PermissionDenied`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `Notification`, `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `Stop`, `StopFailure`, `PreCompact`, `PostCompact`, `PreModelSwitch`, `PostModelSwitch`, `SessionEnd`, `CwdChanged`, `FileChanged`… (đủ danh sách ở docs).
- **Field chung:** `session_id`, `prompt_id` (UUID của prompt đang xử lý), `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, `agent_id`/`agent_type` (trong subagent), `effort`.
  - `SessionStart`: `source` (`startup|resume|clear|compact|fork`), `model`? (có thể thiếu), `agent_type`?, `session_title`?; khi resume có thêm `context_tokens`, `estimated_cache_write_usd`.
  - `PostToolUse`: `tool_name` (`Bash`, `Write`, `Edit`, `Read`… hoặc `mcp__<server>__<tool>`), `tool_input` (file tools có `file_path` tuyệt đối; Windows dùng `\`), `tool_response`, `tool_use_id`, `duration_ms`?, `mcp_server{ name, source }` (v2.1.274+).
  - `PostToolUseFailure`: thêm `error`, `is_interrupt`, `duration_ms`.
  - `InstructionsLoaded`: `file_path`, `memory_type`, `load_reason` (`session_start|nested_traversal|path_glob_match|include|compact`), `globs`? → **biết chính xác file rule nào của ACC được nạp**.
  - `SessionEnd`: `reason` (`clear|resume|logout|prompt_input_exit|other`). Ngân sách mặc định **1,5 s**.
  - `PostModelSwitch`: `from_model`, `to_model`. Không có biến `$CLAUDE_MODEL`.
- **Exit 0 + stdout:** với `SessionStart`/`UserPromptSubmit`, stdout thành context → ACC không in gì.
- **Token/cost:** không có trong hook thường (trừ lúc resume). Có qua **OpenTelemetry** (`claude_code.token.usage`, `claude_code.cost.usage`; cần `CLAUDE_CODE_ENABLE_TELEMETRY=1` + OTLP endpoint) và qua **statusline** (`cost.total_cost_usd`, `context_window.*`).

### 4.4 Codex
Nguồn: https://developers.openai.com/codex/hooks (trang không ghi ngày; đọc 25/11/2026).
- **File:** `/etc/codex/hooks.json`, `$CODEX_HOME/hooks.json` (`~/.codex/hooks.json`; Windows `%USERPROFILE%\.codex\hooks.json`), `.codex/hooks.json` (chỉ project đã trust), hoặc `[hooks]` trong `config.toml`. Hook bật mặc định (`[features] hooks = false` để tắt).
- **Trust:** hook không-managed phải được **review và trust trong `/hooks`**; trust gắn với **hash của định nghĩa hook** → đổi lệnh là phải trust lại.
- **Format:** giống Claude (event → matcher group → `hooks[{ type: "command", command, timeout?, async?, statusMessage? }]`).
- **Event:** `SessionStart`, `SessionEnd`, `SubagentStart`, `SubagentStop`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PreModelRequest`, `PostModelRequest`, `PreCompact`, `PostCompact`, `UserPromptSubmit`, `Stop`, `Interrupt`.
- **Field chung:** `session_id` (subagent dùng id phiên cha), `transcript_path`, `cwd`, `hook_event_name`, `model`; event theo lượt có `turn_id`; nhiều event có `permission_mode`.
  - `PostToolUse`: `tool_name` (`Bash`, `apply_patch`, `mcp__<server>__<tool>`…), `tool_use_id`, `tool_input` (`apply_patch` để patch ở `tool_input.command`), `tool_response`.
  - `PostModelRequest`: `status`, `error`, **`token_usage`** (shape cụ thể **[chưa kiểm chứng]**).
  - `SessionEnd`: `reason` (hiện luôn `other`); chạy cả khi phiên idle 30 phút.
  - `Stop`: **bắt buộc in JSON** khi exit 0.
- Các hook cùng event chạy **song song** → ghi file phải an toàn khi đồng thời. Tool hosted (WebSearch) không đi qua hook.

---

## 5. Capability matrix

### 5.1 Event × tool
Ký hiệu: ✓ có trong docs · ◐ có nhưng thiếu/khác · ✗ không có · ? chưa kiểm chứng.

| Canonical (ACC) | Cursor IDE | Cursor CLI | Kiro IDE | Kiro CLI V3 | Claude Code | Codex |
|---|---|---|---|---|---|---|
| `session.start` | ✓ `sessionStart` | ✓ | ✓ `SessionStart` | ✓ `SessionStart` | ✓ `SessionStart` | ✓ `SessionStart` |
| `session.end` | ✓ `sessionEnd` | ? | ✗ (đóng theo idle) | ✓ `SessionEnd` | ✓ `SessionEnd` | ✓ `SessionEnd` |
| `turn.stop` | ✓ `stop` | ◐ không chạy với `-p` | ✓ `Stop` | ✓ `Stop` | ✓ `Stop` / `StopFailure` | ✓ `Stop` |
| id lượt (đếm lượt, không cần prompt) | ✓ `generation_id` | ✓ | ✗ | ✗ | ✓ `prompt_id` | ✓ `turn_id` |
| `tool.call` | ✓ `postToolUse` | ✓ | ✓ `PostToolUse` | ✓ | ✓ `PostToolUse` | ✓ `PostToolUse` |
| `tool.failed` | ✓ `postToolUseFailure` | ✓ | ✗ | ✗ | ✓ `PostToolUseFailure` | ◐ Bash lỗi vẫn vào `PostToolUse` |
| thời gian tool | ✓ `duration` | ✓ | ✗ | ✗ | ◐ `duration_ms` tuỳ chọn | ✗ |
| `mcp.call` (server + tool) | ✓ `afterMCPExecution.mcp_server_name` | ✓ | ✓ `mcp_<server>_<tool>` | ✓ | ✓ `mcp__acc__…` + `mcp_server` | ✓ `mcp__acc__…` |
| `file.edit` | ✓ `afterFileEdit.file_path` (+ đếm dòng từ `edits`) | ✓ | ◐ `PostFileSave/Create/Delete`, field path ? | ◐ như IDE | ✓ từ `PostToolUse` Write/Edit `file_path` | ◐ parse header `apply_patch` |
| `rules.loaded` | ✗ | ✗ | ✗ | ✗ | ✓ `InstructionsLoaded` | ✗ |
| `subagent.stop` | ✓ `subagentStop` | ✓ | ✗ | ✓ `SubagentStop` | ✓ `SubagentStop` | ✓ `SubagentStop` |
| `context.compact` | ✓ `preCompact` + token context | ✓ | ✓ `PreCompact` (1.4.121+) | ✓ (3.1.0+) | ✓ `PreCompact` | ✓ `PreCompact` |
| `spec.task` | ✗ | ✗ | ◐ `PreTaskExec/PostTaskExec`, payload ? | ◐ | ✗ (`TaskCompleted` là task nội bộ của Claude) | ✗ |
| model | ✓ mọi event | ✓ | ? | ? | ◐ `SessionStart` (tuỳ chọn) + `PostModelSwitch` | ✓ mọi event |
| chế độ | ✓ `composer_mode` | ✓ | ✗ | ✗ | ✓ `permission_mode` | ✓ `permission_mode` |
| workspace | ✓ `workspace_roots` | ✓ | ✓ `cwd` | ✓ `cwd` | ✓ `cwd` | ✓ `cwd` |
| session id | ✓ `conversation_id` | ✓ | ? | ✓ `session_id` | ✓ `session_id` | ✓ `session_id` |
| token/cost | ◐ chỉ context lúc compact | ◐ | ✗ | ✗ | ◐ chỉ qua OTel/statusline | ✓ `PostModelRequest.token_usage` |
| hook chạy nền (`async`) | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ |
| thao tác tay để bật | trust workspace | — | — | — | — | **trust trong `/hooks`** |

### 5.2 Còn thiếu gì
- **Kiro IDE** là chỗ mù nhất: không có SessionEnd, chưa rõ có `session_id` và tên field đường dẫn file. Kế hoạch: bật **probe** 1 ngày (§11) để ghi *tên key* (không ghi giá trị) rồi mới viết normalizer Kiro IDE. Nếu thiếu `session_id`, ACC suy ra phiên theo (workspace, tool, khoảng lặng 30 phút) và đánh dấu `inferred`.
- **Lượt/prompt:** từ 26/11 ACC đăng ký `userPromptSubmit` (Kiro CLI), `UserPromptSubmit` (Kiro IDE, Claude Code, Codex) và `beforeSubmitPrompt` (Cursor) để lấy prompt (§8.5). Hook này **không được in gì ra stdout** với Kiro (stdout vào context của agent), và với Cursor phải luôn exit 0 và in `{"continue":true}` vì Cursor chặn prompt nếu output sai. Số lượt vẫn suy ra từ `generation_id` / `prompt_id` / `turn_id`; Kiro đếm `Stop`.
- **Nội dung code** có trong `edits`, `tool_input.content`, `tool_output`, `result_json`… Từ 26/11 ACC giữ chúng trong **kho nội dung** (§8.5) sau khi che secret; bảng metadata vẫn chỉ có đường dẫn và số dòng thêm/bớt.

### 5.3 Token và chi phí (A12: không hiện trong Phase 1)
| Tool | Có gì | Phase 1 |
|---|---|---|
| Cursor | `preCompact`: `context_tokens`, `context_window_size`, `context_usage_percent` | Chỉ lưu `context_usage_percent` thành "context đỉnh %"; không lưu số token |
| Kiro | Không có trong hooks | Không hiện |
| Claude Code | OTel `claude_code.token.usage` / `claude_code.cost.usage`; statusline `cost.total_cost_usd` | Không làm (cần OTLP receiver local hoặc chiếm statusline). Để Phase 2 |
| Codex | `PostModelRequest.token_usage` | Không đăng ký hook này, không lưu (A12) |

### 5.4 Nối lời gọi MCP `get_rules` với phiên
1. **Nguồn chính là hook phía agent** (có session id): Cursor `afterMCPExecution` có `mcp_server_name == "acc"` và `tool_name == "get_rules"`; Claude/Codex `tool_name == "mcp__acc__get_rules"`; Kiro `tool_name == "mcp_acc_get_rules"`. Tên server lấy từ `registry/mcp/servers.yaml` (mặc định `acc`), không hard-code.
2. **Nguồn phụ là chính MCP server** ghi `mcp_calls` (ts, tool, artifact id trả về, `clientInfo.name/version` từ `initialize`, cwd của process). Server không biết session id (một process MCP phục vụ nhiều phiên), nên ingest **ghép** `mcp_calls` với `mcp.call` của hook theo: cùng tool, cùng workspace, cùng client, |Δt| ≤ 5 s, chọn cặp gần nhất. Ghép được thì phiên biết **rule nào** đã nhận.
3. Không ghép được (vd Kiro IDE không gửi tool hook): vẫn hiện "Got rules (MCP, ước lượng)" nếu có `mcp_calls` từ client Kiro trong khung thời gian của phiên.
4. Claude Code còn có `InstructionsLoaded`: file nằm trong `managed_files` → "Rules in repo loaded".

Badge của phiên: `mcp` (đã gọi `get_rules`) > `files` (rule always-on có trong repo, hoặc `InstructionsLoaded` thấy rule của ACC) > `none`.

---

## 6. Lỗi Phase 0 phát hiện khi kiểm chứng (M0, sửa trước)

Render thử `renderXxxHooks([{ event: 'sessionStart', command }])` trên box (commit `e50a921`) rồi so với docs:

| Adapter | Đang render | Docs yêu cầu | Hậu quả |
|---|---|---|---|
| cursor | `.cursor/hooks.json` = `{ "hooks": { "sessionStart": [...] } }`, merge bằng `{ ...base, ...patch }` | Phải có `"version": 1`; mỗi event là **danh sách**, phải nối thêm | File mới thiếu `version`. Ở `shop-web` (đang có `sessionStart` riêng), **mảng `sessionStart` của anh bị thay bằng của ACC** |
| kiro | `.kiro/hooks/acc-sessionStart.json`, `"trigger": "sessionStart"` | Trigger PascalCase `SessionStart` (alias chỉ có `agentSpawn`/`AgentSpawn`) | Hook re-sync có thể không chạy trong Kiro **[cần thử trên máy anh]** |
| claude-code | `{ "hooks": { "sessionStart": [{ "command" }] } }` | `SessionStart` + `[{ matcher?, hooks: [{ type: "command", command }] }]` | Sai tên event và thiếu một tầng → Claude bỏ qua hoặc báo lỗi |
| codex | như claude-code | như Claude | Như trên; thêm nữa Codex cần trust |

Cách sửa: mỗi adapter có bảng map event chuẩn → tên gốc (§7.2), writer riêng cho từng format, merge kiểu **append + nhận diện entry của ACC** (§10.1). Thêm test snapshot theo đúng ví dụ trong docs.

---

## 7. Event model chuẩn hoá

### 7.1 `AgentEvent` (`@acc/core`)
```ts
export type AgentEventType =
  | 'session.start' | 'session.end'
  | 'turn.stop' | 'turn.error'
  | 'tool.call' | 'tool.failed'
  | 'mcp.call'
  | 'file.edit'
  | 'shell.exec'
  | 'subagent.start' | 'subagent.stop'
  | 'context.compact'
  | 'model.switch'
  | 'rules.loaded'
  | 'spec.task'
  // suy ra lúc ingest, hook không gửi:
  | 'rules.fetched' | 'policy.locked_edit' | 'policy.managed_edit';

export type ToolCategory = 'read' | 'write' | 'shell' | 'search' | 'web' | 'mcp' | 'task' | 'other';

export interface AgentEvent {
  v: 1;                          // version schema của spool
  target: 'cursor' | 'kiro' | 'claude-code' | 'codex' | string;
  surface: 'ide' | 'cli' | 'unknown';
  native: string;                // tên event gốc, vd 'afterFileEdit'
  type: AgentEventType;
  ts: number;                    // epoch ms, lúc hook chạy
  hookMs?: number;               // thời gian hot path tự đo
  sessionKey: string | null;     // conversation_id | session_id; null → suy ra lúc ingest
  turnKey?: string;              // generation_id | prompt_id | turn_id
  root?: string;                 // workspace root tuyệt đối, chỉ để map, không lưu vào DB
  tool?: { name: string; category: ToolCategory; durationMs?: number; ok?: boolean; failure?: string; useId?: string };
  mcp?: { server: string; tool: string; argKeys?: string[] };
  file?: { path: string; op: 'create' | 'edit' | 'delete'; added?: number; removed?: number };
  shell?: { program: string; sub?: string };
  subagent?: { type?: string; status?: string; toolCalls?: number; files?: number; durationMs?: number };
  context?: { pct?: number };      // chỉ phần trăm, không lưu số token (A12)
  model?: string;
  mode?: string;                 // composer_mode | permission_mode
  end?: { reason?: string; status?: string; durationMs?: number };
  rules?: { file: string; reason: string };
  probeKeys?: string[];          // chỉ khi bật probe
}
```

### 7.2 Map event gốc → canonical (chỉ những event ACC đăng ký)

| Canonical | Cursor | Kiro | Claude Code | Codex |
|---|---|---|---|---|
| session.start | `sessionStart` | `SessionStart` | `SessionStart` | `SessionStart` |
| session.end | `sessionEnd` | `SessionEnd` (CLI V3) | `SessionEnd` | `SessionEnd` |
| turn.stop / turn.error | `stop` (`status`) | `Stop` | `Stop` / `StopFailure` | `Stop` |
| tool.call / tool.failed | `postToolUse` (bỏ `MCP:*`), `postToolUseFailure` | `PostToolUse` | `PostToolUse`, `PostToolUseFailure` (async) | `PostToolUse` (async) |
| mcp.call | `afterMCPExecution` | `PostToolUse` có `mcp_*` | `PostToolUse` có `mcp__*` | `PostToolUse` có `mcp__*` |
| file.edit | `afterFileEdit` | `PostFileCreate/Save/Delete` | từ `PostToolUse` Write/Edit/MultiEdit | từ `PostToolUse` `apply_patch` |
| shell.exec | từ `postToolUse` `Shell` | từ `PostToolUse` nhóm shell | từ `PostToolUse` `Bash`/`PowerShell` | từ `PostToolUse` `Bash` |
| subagent.* | `subagentStop` | `SubagentStop` (CLI V3) | `SubagentStart`, `SubagentStop` | `SubagentStart`, `SubagentStop` |
| context.compact | `preCompact` | `PreCompact` | `PreCompact` | `PreCompact` |
| model.switch | — | — | `PostModelSwitch` (async) | — (model có sẵn trong field chung) |
| rules.loaded | — | — | `InstructionsLoaded` (async) | — |
| spec.task | — | `PostTaskExec` | — | — |

**Không đăng ký:** `preToolUse`, `beforeShellExecution`, `beforeMCPExecution`, `beforeReadFile`, `subagentStart` của Cursor (permission hook), Tab hooks, `PermissionRequest`, `Notification`, `MessageDisplay`. **Đăng ký từ 26/11 để ghi nội dung:** `beforeSubmitPrompt`, `afterAgentResponse`, `afterAgentThought`, `afterFileEdit`, `afterShellExecution` (Cursor); `userPromptSubmit` (Kiro CLI); `UserPromptSubmit`, `Stop`, `PostToolUse`, `PostFileSave/Create/Delete` (Kiro IDE); `UserPromptSubmit` + transcript (Claude Code, Codex).

### 7.3 Interface trong adapter (thay `hooks?: HooksCapability // Phase 2` của §7.1 Phase 0)
```ts
export interface HooksCapability {
  format: 'cursor-v1' | 'claude-settings' | 'codex-hooks' | 'kiro-v1';
  events: { canonical: AgentEventType | 'resync'; native: string; matcher?: string; async?: boolean }[];
  stdout(native: string): '' | '{}\n';           // Cursor '{}', Codex Stop '{}', còn lại ''
  paths: { workspace: string; user?: string };    // vd '.cursor/hooks.json', '~/.cursor/hooks.json'
  needsTrust?: 'codex-hooks' | 'workspace-trust';
  normalize(native: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[]; // hàm thuần, chạy trong hot path
}
```
`normalize` chỉ đọc field **có tên trong allowlist** của từng event, không bao giờ serialize nguyên payload.

---

## 8. DB (Drizzle, `node:sqlite`)

### 8.1 Bảng mới
```ts
// packages/db/src/schema.ts (bổ sung)
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const agentSessions = sqliteTable('agent_sessions', {
  id: text('id').primaryKey(),                          // ulid local
  targetId: text('target_id').notNull(),                // cursor | kiro | claude-code | codex
  nativeId: text('native_id'),                          // conversation_id / session_id; null nếu suy ra
  inferred: integer('inferred', { mode: 'boolean' }).notNull().default(false),
  surface: text('surface').notNull().default('unknown'), // ide | cli | unknown
  workspaceId: text('workspace_id').notNull(),          // chỉ repo đã đăng ký (§8.3)
  machineId: text('machine_id').notNull(),
  memberId: text('member_id').notNull().default('me'),
  mode: text('mode'),
  model: text('model'),
  gitBranch: text('git_branch'),                        // đọc .git/HEAD lúc ingest, để nối feature Spec Kit
  rulesVersion: text('rules_version'),                  // sync_run gần nhất trước started_at
  startedAt: text('started_at').notNull(),
  lastEventAt: text('last_event_at').notNull(),
  endedAt: text('ended_at'),
  endReason: text('end_reason'),
  status: text('status').notNull(),                     // running | idle | ended | error
  turns: integer('turns').notNull().default(0),
  toolCalls: integer('tool_calls').notNull().default(0),
  toolFailures: integer('tool_failures').notNull().default(0),
  fileEdits: integer('file_edits').notNull().default(0),
  mcpCalls: integer('mcp_calls').notNull().default(0),
  rulesSource: text('rules_source').notNull().default('none'), // mcp | files | none
  lockedEdits: integer('locked_edits').notNull().default(0),
  managedEdits: integer('managed_edits').notNull().default(0),
  subagents: integer('subagents').notNull().default(0),
  contextPeakPct: integer('context_peak_pct'),
  specFeature: text('spec_feature'),                    // vd '005-account-address-geofencing'
}, (t) => [
  uniqueIndex('agent_sessions_native').on(t.targetId, t.machineId, t.nativeId),
  index('agent_sessions_ws_started').on(t.workspaceId, t.startedAt),
]);

export const agentEvents = sqliteTable('agent_events', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull(),
  seq: integer('seq').notNull(),
  ts: text('ts').notNull(),
  type: text('type').notNull(),                         // AgentEventType
  native: text('native').notNull(),
  tool: text('tool'),
  category: text('category'),
  path: text('path'),                                   // POSIX, tương đối với workspace root
  ok: integer('ok', { mode: 'boolean' }),
  durationMs: integer('duration_ms'),
  metaJson: text('meta_json'),                          // chỉ field allowlist (§8.4)
}, (t) => [index('agent_events_session').on(t.sessionId, t.seq)]);

export const agentSessionFiles = sqliteTable('agent_session_files', {
  sessionId: text('session_id').notNull(),
  path: text('path').notNull(),
  edits: integer('edits').notNull(),
  added: integer('added'),
  removed: integer('removed'),
  managed: integer('managed', { mode: 'boolean' }).notNull().default(false),
  locked: integer('locked', { mode: 'boolean' }).notNull().default(false),
  firstAt: text('first_at').notNull(),
  lastAt: text('last_at').notNull(),
}, (t) => [primaryKey({ columns: [t.sessionId, t.path] })]);

export const mcpCalls = sqliteTable('mcp_calls', {             // đã có trong §13.2 Phase 0, giờ mới làm
  id: text('id').primaryKey(),
  ts: text('ts').notNull(),
  tool: text('tool').notNull(),
  argKeysJson: text('arg_keys_json'),
  artifactIdsJson: text('artifact_ids_json'),
  clientName: text('client_name'),
  clientVersion: text('client_version'),
  workspaceId: text('workspace_id'),
  sessionId: text('session_id'),                        // điền lúc ghép (§5.4)
  durationMs: integer('duration_ms'),
});

export const hookHealth = sqliteTable('hook_health', {
  targetId: text('target_id').notNull(),
  workspaceId: text('workspace_id').notNull(),          // '*' cho user scope
  native: text('native').notNull(),
  lastSeenAt: text('last_seen_at'),
  count: integer('count').notNull().default(0),
  p95Ms: integer('p95_ms'),
  lastProblem: text('last_problem'),                    // vd 'missing session_id', 'unknown payload keys'
}, (t) => [primaryKey({ columns: [t.targetId, t.workspaceId, t.native] })]);

export const specFeatures = sqliteTable('spec_features', {
  workspaceId: text('workspace_id').notNull(),
  featureId: text('feature_id').notNull(),              // tên thư mục trong specs/
  stage: text('stage').notNull(),                       // §13
  tasksTotal: integer('tasks_total').notNull().default(0),
  tasksDone: integer('tasks_done').notNull().default(0),
  artifactsJson: text('artifacts_json').notNull(),      // ['spec.md','plan.md',...]
  lastSessionId: text('last_session_id'),
  updatedAt: text('updated_at').notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.featureId] })]);
```
Migration thêm vào chuỗi `MIGRATION` trong `packages/db/src/client.ts` (giữ kiểu `CREATE TABLE IF NOT EXISTS` như Phase 0). Bảng `drift_events` thêm cột `session_id` (nullable) và giá trị `detected_by = 'agent-session'`.

### 8.2 Luồng ghi
```
hook (Cursor/Kiro/Claude/Codex)
  └─ node ~/.acc/bin/acc-hook.mjs <target> <native>     ← hot path, không mở DB
       └─ append 1 dòng JSON vào ~/.acc/spool/<yyyymmdd>-<target>[-<pid>].ndjson
acc sessions ingest   ← chạy lazy: khi dashboard/API đọc dữ liệu, khi chạy `acc sessions`, khi MCP server nhận lệnh,
                         và tách nền (detached) sau `session.end` / `turn.stop`
  ├─ đọc spool, map workspace, gom phiên, suy ra event (§9.4)
  ├─ ghi agent_sessions / agent_events / agent_session_files / hook_health
  └─ xoá spool đã ingest (đổi tên sang .done trước, xoá sau khi commit transaction)
```

### 8.3 Retention (A13: 180 ngày)
- `agent_events`, `mcp_calls`, `agent_sessions`, `agent_session_files`: **180 ngày**, tính theo `ts`/`last_event_at`. `drift_events` do phiên tạo theo cùng mốc. `spec_features`: giữ (là trạng thái hiện tại, không phải lịch sử). `hook_health`: giữ, ghi đè.
- **Ước lượng dung lượng DB** (giả định, đo lại khi dogfood): ~30 phiên/ngày × ~80 event/phiên ≈ 2.400 event/ngày; mỗi dòng `agent_events` + index ≈ 250 byte → ~0,6 MB/ngày, **~110 MB sau 180 ngày**; `agent_sessions`, `agent_session_files`, `mcp_calls` thêm ~10–20 MB. Tổng dự kiến **~130 MB/máy**, trần cảnh báo 500 MB (`acc doctor`). Ngày nặng (nhiều subagent) có thể gấp 3, vẫn dưới trần.
- Spool tối đa 50 MB; vượt thì bỏ file cũ nhất và ghi `hook_health.lastProblem = 'spool overflow'`.
- Event từ thư mục **không thuộc workspace đã đăng ký** bị bỏ ngay lúc ingest (không lưu gì, kể cả đường dẫn). Chỉ đếm số lượng để gợi ý "Có agent chạy ở repo chưa đăng ký, thêm repo?" (không hiện tên).
- Cấu hình ở `~/.acc/machine.yaml`:
```yaml
telemetry:
  enabled: true               # Phase 0 để false; `acc hooks install` bật lên
  retention: { days: 180 }    # A13; đổi được nếu cần
  shell: program+sub          # off | program | program+sub
  probe: false                # §11, tự tắt sau 24h
```
- `acc sessions prune` tự chạy trong ingest, tối đa 1 lần/ngày: xoá theo lô 5.000 dòng (không khoá DB lâu) mọi dòng cũ hơn 180 ngày, xoá `agent_session_files`/`agent_events` của phiên bị xoá, rồi `PRAGMA incremental_vacuum` (hoặc `VACUUM` mỗi tuần khi DB > 200 MB) để trả lại dung lượng.

### 8.4 Cam kết riêng tư và redaction
**Bảng metadata (`agent_events`, spool metadata) không bao giờ chứa:** prompt, `tool_input` nguyên vẹn, `tool_output`, `tool_response`, `result_json`, `edits[].old_string/new_string`, `content`, `last_assistant_message`, `summary`, `task`, `text`, `user_email`, `transcript_path`, `model_params`, biến môi trường. (Cập nhật 26/11: các trường nội dung đi vào **kho nội dung riêng** ở §8.5, đã che secret, và chỉ khi công tắc nội dung của repo đang bật.)

**Không bao giờ ghi, ở bất kỳ kho nào:** `user_email`, `model_params`, biến môi trường, nội dung file `.env*`, mọi thứ dưới `~/.ssh` và `~/.aws` (chỉ giữ đường dẫn và chữ `redacted`).

**Được ghi (allowlist):**
| Dữ liệu | Cách ghi |
|---|---|
| Đường dẫn file | Tương đối với workspace root, POSIX. Ngoài workspace → `<outside>/<sha256 8 ký tự>`; thư mục home → `~` |
| Shell | `program` = basename của token đầu (`pnpm`). `sub` chỉ khi program nằm trong allowlist (`git`, `pnpm`, `npm`, `npx`, `yarn`, `turbo`, `acc`, `specify`, `node`) và token thứ hai không bắt đầu bằng `-` (vd `git commit`). Không ghi tham số |
| MCP | server, tool, **tên key** của tham số (vd `["paths"]`). Artifact id chỉ lấy từ phía ACC MCP server |
| Số liệu | số dòng thêm/bớt (tính từ `edits` trong bộ nhớ rồi bỏ), thời gian, status, failure type |
| Định danh | session id gốc, `generation_id`/`prompt_id`/`turn_id`, model, mode, subagent type |

**Thời gian giữ:** metadata chỉ nằm trên máy anh và tự xoá sau **180 ngày** (A13, §8.3); nội dung tự xoá sau **30 ngày** (§8.5). `acc sessions prune --all` xoá ngay toàn bộ cả hai, `acc telemetry off` dừng ghi.

**Bảo đảm bằng code:** normalizer chỉ đọc field có trong allowlist; test "sentinel" bơm chuỗi `ACC_SECRET_SENTINEL` vào mọi field cấm của payload mẫu rồi kiểm tra spool + DB không chứa chuỗi đó (§18). Dashboard giữ toggle **Redact names** để che tên repo/file khi chia sẻ màn hình; từ 26/11 toggle này cũng ẩn mọi đoạn nội dung (prompt, câu trả lời, input/output, diff).

### 8.5 Nội dung phiên (A5 mới, 26/11/2026)
**Ghi gì.** Prompt, câu trả lời (và suy nghĩ khi tool đưa ra), input và output của từng tool call, lệnh shell đầy đủ, thay đổi code (diff hoặc nội dung file mới). Mỗi event metadata có `cid`; bản ghi nội dung cùng `cid` nối với nó.

**Đường nóng (hook).** Chỉ che secret rồi **append** một dòng JSON vào spool riêng `~/.acc/content-spool/`. Không diff, không nén, không index ở đây. Luôn fail-open. Chỉ ghi khi `~/.acc/content.json` (do `acc` sinh, danh sách repo đang bật) có repo đó; thiếu file thì coi như tắt. Kiro CLI/IDE: hook `userPromptSubmit`/`UserPromptSubmit` **không in gì** ra stdout; Cursor `beforeSubmitPrompt` in `{"continue":true}`.

**Ingest (`acc sessions ingest`).** Đọc spool, dựng diff, đọc `transcript_path` của Claude Code/Codex để lấy câu trả lời cuối (chỉ đọc đuôi file, sau lượt, không chặn agent), nén, ghi và lập chỉ mục.

**Che secret.** Trước khi ghi, kể cả vào spool: khoá API (`sk-…`, Stripe, Slack, GCP, AWS), bearer/basic, JWT, token GitHub/npm, khối private key, `password=`/`secret=`/`token=`/`api_key=`…, connection string có mật khẩu, header kiểu `authorization:`/`x-*-secret:`. Nội dung `.env*` và mọi thứ dưới `~/.ssh`, `~/.aws` không bao giờ được lưu (giữ đường dẫn + `redacted`). Mỗi mẫu có unit test; có thêm test bơm secret mẫu và kiểm tra không có byte nào xuống đĩa.

**Lưu trữ.** `~/.acc/content/<yyyy-mm>/<session-id>/content.ndjson.gz` (tôn trọng `ACC_HOME`). Mỗi lần ingest nối thêm **một gzip member** vào file của phiên (gzip nối được, đọc lại bằng offset, không phải giải nén cả file; zstd cần native module nên bỏ). `acc.db` chỉ giữ chỉ mục `agent_content` (session, event, file, offset, độ dài, dòng, kích thước, kind, tool) và `workspace_content` (công tắc). Thư mục 0700, file 0600. Không mã hoá thêm. `acc db backup` không chép `content/` trừ khi có `--with-content`.

**Giữ bao lâu.** Nội dung 30 ngày; metadata 180 ngày (A13). `acc sessions prune` xoá cả hai.

**Không rời máy.** Không có code path nào gửi nội dung đi đâu; code ghi chú `PRIVACY` ở mọi chỗ chạm vào nó. **Team Center (Phase 2) phải loại `~/.acc/content/`, `~/.acc/content-spool/` và bảng `agent_content` khỏi đồng bộ.**

**Ghi chú riêng tư (cho người dùng).** *Lưu gì:* prompt, câu trả lời, input/output tool, diff, sau khi che secret. *Ở đâu:* `~/.acc/content/` trên máy này. *Bao lâu:* 30 ngày. *Tắt:* `acc content off --workspace <id>` hoặc Settings › Privacy (tắt thì chỉ còn metadata từ lúc đó; dữ liệu đã lưu vẫn còn tới khi xoá hoặc hết hạn). *Xoá:* `acc content purge [--workspace <id>] [--before <date>] --yes`, hoặc `acc sessions prune --all --yes`. *Xem:* `acc content status`.

**Ngoại lệ (quyết định của chủ sở hữu, 02/12/2026).** Chat chạy qua ACP (`acc run`, trang Agents của dashboard) vẫn được lưu nội dung khi công tắc nội dung của workspace tắt. Chính người dùng gõ chat đó vào ACC, và không lưu thì trang chat sẽ trống sau khi tải lại. Công tắc chỉ chặn hook và importer ghi nội dung phiên của công cụ khác. Đừng cho đường ACP đọc công tắc khi chưa hỏi chủ sở hữu.

---

## 9. Ingestion: `acc-hook` (hot path) và `acc sessions ingest`

### 9.1 Yêu cầu
- p50 < 30 ms, **p95 < 50 ms** trên macOS (Apple Silicon); < 80 ms trên Windows. Đo trên box (Linux, Node 24.22): prototype chỉ dùng `node:fs` p50 26,7 ms / p95 34,4 ms; `node -e 0` p50 20,7 ms; ghi thẳng `node:sqlite` p50 28,1 ms. Chi phí chính là khởi động Node, nên hot path **không được import** `@acc/core`, Drizzle, yaml, zod. Phải đo lại trên Mac của anh ở M1.
- **Luôn exit 0**, in đúng thứ tool cần: `{}` cho mọi event Cursor; `{}` cho Codex `Stop`; không in gì với Kiro, Claude, các event Codex khác.
- Không bao giờ chặn: đọc stdin tối đa 1 MB, hẹn giờ cứng 300 ms rồi tự thoát (stdin không đóng, đĩa đầy, HOME không ghi được → vẫn exit 0).
- Không đụng DB trong hot path: tránh khoá SQLite khi Codex chạy hook song song, tránh chạy migration, tránh làm hỏng DB.

### 9.2 Lệnh
- Hook gọi: `node "<HOME>/.acc/bin/acc-hook.mjs" <target> <native>`. Shim là **bundle một file** (esbuild) từ `packages/hooks-runtime/src/hook.ts`, được `acc hooks install` copy vào `~/.acc/bin/`. Đường dẫn **cố định** để Codex không phải trust lại khi ACC đổi chỗ hay nâng cấp (trust gắn với hash của định nghĩa hook, không phải nội dung script).
- `acc hook <target> <native>`: cùng logic nhưng đi qua CLI đầy đủ, để thử tay (`echo '{…}' | acc hook cursor afterFileEdit`). Không dùng trong hook thật vì CLI khởi động chậm hơn.
- Hook re-sync Phase 0 (`resync.js`) giữ nguyên là entry riêng trên `sessionStart`.

### 9.3 Hot path làm gì
```ts
// packages/hooks-runtime/src/hook.ts (rút gọn)
const [target, native] = process.argv.slice(2);
const started = performance.now();
const finish = () => { process.stdout.write(stdoutFor(target, native)); process.exit(0); };
setTimeout(finish, 300).unref();
readStdin(1 << 20).then((raw) => {
  try {
    if (!existsSync(TELEMETRY_FLAG)) return;          // ~/.acc/telemetry.on, không parse yaml
    const payload = JSON.parse(raw || '{}');
    if (target === 'claude-code' && 'cursor_version' in payload) return; // Cursor đang chạy hook của Claude (§9.5)
    for (const ev of NORMALIZERS[target](native, payload, process.env)) {
      ev.hookMs = Math.round(performance.now() - started);
      appendFileSync(spoolFile(target), JSON.stringify(ev) + '\n'); // O_APPEND, mỗi dòng < 4 KB
    }
  } catch { /* fail open */ }
}).finally(finish);
```
Normalizer của từng tool nằm trong cùng bundle, là hàm thuần, test bằng fixture.

### 9.4 Ingest làm gì
1. Map `root`/`cwd`/`workspace_roots[0]` → `workspace_id` bằng so tiền tố dài nhất với path của workspace (chuẩn hoá `\` → `/`, không phân biệt hoa thường trên macOS/Windows). Git worktree: đọc file `.git` để ra repo gốc.
2. Gom phiên theo `(target, machine, sessionKey)`. Không có `sessionKey` (Kiro IDE nếu thiếu): cùng `(target, workspace)`, khoảng lặng > 30 phút thì mở phiên mới, `inferred = true`.
3. Trạng thái: `running` nếu event cuối < 10 phút và chưa `session.end`; `idle` sau 10 phút; `ended` khi có `session.end`, hoặc sau 30 phút không có event với tool không có SessionEnd (Kiro IDE); `error` khi `turn.error` hoặc `reason = error`.
4. Suy ra:
   - `rules.fetched`: `mcp.call` vào server ACC, tool `get_rules` (đếm cả `get_skill`, `search`) → ghép `mcp_calls` (§5.4).
   - `policy.managed_edit` / `policy.locked_edit`: `file.edit` vào path có trong `managed_files` của workspace; locked/critical lấy từ metadata artifact. Đồng thời kiểm hash nhanh đúng file đó; lệch thì tạo `drift_events` (`detected_by = 'agent-session'`, kèm `session_id`) → hiện ở tab Drift.
   - `turns`: số `turnKey` khác nhau (Kiro: số `turn.stop`).
   - `specFeature`: nhánh git khớp `^\d{3}-`, hoặc file sửa nằm trong `specs/<feature>/`.
5. Cập nhật `hook_health`: lần cuối thấy event, p95 `hookMs`, vấn đề payload (thiếu `session_id`, key lạ).

### 9.5 Chống ghi trùng
- Cursor chạy hook của Claude (`.claude/settings*.json`) → hot path bỏ event `claude-code` có `cursor_version`; Cursor đã có event từ `.cursor/hooks.json`.
- Re-sync `sessionStart` cũng chạy 2 lần trong Cursor khi bật cả adapter Claude. Re-sync idempotent nên chấp nhận, `acc doctor` cảnh báo.
- Cursor `postToolUse` có `tool_name` bắt đầu bằng `MCP:` bị bỏ; dùng `afterMCPExecution` (có `mcp_server_name`).
- Ingest bỏ bản trùng theo `(session, tool_use_id, type)` khi có `tool_use_id`.

---

## 10. Cài hook cho từng adapter

### 10.1 Quy tắc chung
- Lệnh `acc hooks install [ws…|--all] [--target t] [--scope workspace|user] [--dry-run]`. Khi `telemetry.enabled`, `acc sync` cũng render hook telemetry.
- **Merge kiểu append:** đọc file đang có, bỏ mọi entry của ACC (nhận diện bằng `acc-hook.mjs` hoặc `resync.js` trong command, hoặc `name` bắt đầu bằng `acc-` với Kiro), rồi nối entry mới vào **cuối** mảng của từng event. Không đụng entry của anh. Idempotent: chạy 2 lần ra cùng một file.
- `acc hooks uninstall` chỉ gỡ entry của ACC; file rỗng do ACC tạo thì xoá file.
- Scope mặc định `workspace` (A11). File hook của repo đã bị git track (T2 Phase 0, `tracked-skipped`) thì **không sửa**: chuyển tool đó sang scope `user` và ghi rõ trong `acc hooks status`. Ở scope `user`, ingest vẫn bỏ event từ repo chưa đăng ký.
- `delivery: local` → file mới được thêm vào `.git/info/exclude` như Phase 0.
- Timeout khai báo 5 s. Không đặt `failClosed` hay `onFailure: "block"`.
- Ví dụ dưới đây dùng `/Users/thien/.acc/bin/acc-hook.mjs`; ACC luôn ghi đường dẫn tuyệt đối đã mở `~`.

### 10.2 Cursor: `.cursor/hooks.json` (user: `~/.cursor/hooks.json`)
```json
{
  "version": 1,
  "hooks": {
    "sessionStart":       [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor sessionStart", "timeout": 5 }],
    "sessionEnd":         [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor sessionEnd", "timeout": 5 }],
    "postToolUse":        [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor postToolUse", "timeout": 5 }],
    "postToolUseFailure": [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor postToolUseFailure", "timeout": 5 }],
    "afterMCPExecution":  [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor afterMCPExecution", "timeout": 5 }],
    "afterFileEdit":      [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor afterFileEdit", "timeout": 5 }],
    "subagentStop":       [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor subagentStop", "timeout": 5 }],
    "preCompact":         [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor preCompact", "timeout": 5 }],
    "stop":               [{ "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" cursor stop", "timeout": 5 }]
  }
}
```
- stdout luôn `{}`. Không bao giờ trả `followup_message` nên không tạo vòng lặp `stop`.
- Windows: PowerShell chạy được `node "C:\Users\…\.acc\bin\acc-hook.mjs" cursor stop`; path luôn trong `"`, không dùng `&&`, `|`.
- Project hook chỉ chạy khi workspace được trust; `acc hooks status` nhắc nếu sau khi cài chưa thấy event.

### 10.3 Kiro: `.kiro/hooks/acc-telemetry.json` (user: `~/.kiro/hooks/acc-telemetry.json`, chỉ CLI V3)
```json
{
  "version": "v1",
  "hooks": [
    { "name": "acc-session-start", "trigger": "SessionStart",   "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro SessionStart" },   "timeout": 5 },
    { "name": "acc-stop",          "trigger": "Stop",           "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro Stop" },           "timeout": 5 },
    { "name": "acc-post-tool",     "trigger": "PostToolUse",    "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro PostToolUse" },    "timeout": 5 },
    { "name": "acc-file-create",   "trigger": "PostFileCreate", "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro PostFileCreate" }, "timeout": 5 },
    { "name": "acc-file-save",     "trigger": "PostFileSave",   "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro PostFileSave" },   "timeout": 5 },
    { "name": "acc-file-delete",   "trigger": "PostFileDelete", "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro PostFileDelete" }, "timeout": 5 },
    { "name": "acc-task-done",     "trigger": "PostTaskExec",   "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro PostTaskExec" },   "timeout": 5 },
    { "name": "acc-pre-compact",   "trigger": "PreCompact",     "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro PreCompact" },     "timeout": 5 },
    { "name": "acc-session-end",   "trigger": "SessionEnd",     "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro SessionEnd" },     "timeout": 5 },
    { "name": "acc-subagent-stop", "trigger": "SubagentStop",   "action": { "type": "command", "command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" kiro SubagentStop" },   "timeout": 5 }
  ]
}
```
- **Không in gì ra stdout** (SessionStart/PreCompact sẽ đưa stdout vào context). Luôn exit 0 (ở IDE, mã khác 0 có thể chặn).
- `SessionEnd`, `SubagentStop` chỉ CLI V3 bắn. IDE bỏ qua trigger không hỗ trợ hay báo lỗi validate: **[chưa kiểm chứng]** → nếu báo lỗi thì tách thành `acc-telemetry.json` (chung) + `acc-telemetry-cli.json`.
- Không đăng ký `PreToolUse`, `UserPromptSubmit`, `PreTaskExec` (có thể chặn).
- Hook re-sync Phase 0 đổi tên file thành `.kiro/hooks/acc-resync.json`, trigger `SessionStart`.
- Windows: shell mà Kiro dùng để chạy command **[chưa kiểm chứng]** → test tay trên máy Windows trước khi mời team.

### 10.4 Claude Code: `.claude/settings.local.json` (delivery local) / `.claude/settings.json` (commit) / `~/.claude/settings.json` (user)
```json
{
  "hooks": {
    "SessionStart":       [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "SessionStart"], "timeout": 5 }] }],
    "SessionEnd":         [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "SessionEnd"], "timeout": 1 }] }],
    "PostToolUse":        [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "PostToolUse"], "async": true, "timeout": 5 }] }],
    "PostToolUseFailure": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "PostToolUseFailure"], "async": true, "timeout": 5 }] }],
    "SubagentStart":      [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "SubagentStart"], "async": true, "timeout": 5 }] }],
    "SubagentStop":       [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "SubagentStop"], "timeout": 5 }] }],
    "Stop":               [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "Stop"], "timeout": 5 }] }],
    "StopFailure":        [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "StopFailure"], "timeout": 5 }] }],
    "PreCompact":         [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "PreCompact"], "timeout": 5 }] }],
    "InstructionsLoaded": [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "InstructionsLoaded"], "async": true, "timeout": 5 }] }],
    "PostModelSwitch":    [{ "hooks": [{ "type": "command", "command": "node", "args": ["/Users/thien/.acc/bin/acc-hook.mjs", "claude-code", "PostModelSwitch"], "async": true, "timeout": 5 }] }]
  }
}
```
- Exec form (`command` + `args`) không qua shell → không lo quote trên Windows. Cursor có hiểu `args` khi đọc file của Claude không: **[chưa kiểm chứng]**; nếu không, Cursor chỉ chạy `node` trống (vô hại), và ACC đã bỏ event này (§9.5).
- Không in stdout. `SessionEnd` đặt `timeout: 1` cho vừa ngân sách 1,5 s.

### 10.5 Codex: `.codex/hooks.json` (project phải được trust) / `~/.codex/hooks.json`
Format như Claude nhưng `command` là chuỗi (`args` với Codex **[chưa kiểm chứng]**): `"command": "node \"/Users/thien/.acc/bin/acc-hook.mjs\" codex PostToolUse"`. Event: `SessionStart`, `SessionEnd`, `PostToolUse` (async), `SubagentStart`, `SubagentStop`, `Stop` (in `{}`), `PreCompact`. Không đăng ký `PostModelRequest` (chỉ để lấy token, A12).
- Sau khi cài, `acc hooks status` hiện "Codex: open /hooks and trust 7 ACC hooks". Lệnh cố định (§9.2) nên chỉ phải trust một lần.
- Không ghi cùng lúc `hooks.json` và `[hooks]` trong `config.toml` ở cùng một layer (Codex sẽ cảnh báo).

### 10.6 macOS và Windows
- Đường dẫn shim: `path.join(os.homedir(), '.acc', 'bin', 'acc-hook.mjs')`, ghi dạng tuyệt đối, không dựa vào shell mở `~`.
- `node` phải có trên PATH của tool. App mở từ Dock trên macOS có thể không thấy PATH của nvm/fnm/volta → khi phát hiện, `acc hooks install` ghi **đường dẫn tuyệt đối của `process.execPath`** thay cho `node`; `acc doctor` cảnh báo khi phiên bản Node đó bị gỡ.
- Spool ghi bằng `appendFileSync` (O_APPEND). Trên Windows dùng file spool **theo PID** để tránh khoá file khi hook chạy song song.

---

## 11. CLI bổ sung

| Lệnh | Mô tả |
|---|---|
| `acc hooks install [ws…\|--all] [--target] [--scope workspace\|user] [--dry-run]` | Copy shim vào `~/.acc/bin`, render hook telemetry + re-sync theo §10, bật `telemetry.enabled` |
| `acc hooks uninstall [ws…\|--all] [--target]` | Chỉ gỡ entry của ACC |
| `acc hooks status [--json]` | Theo tool × repo: cài ở đâu, lần cuối thấy event, p95 hook, việc cần làm (trust Codex, trust workspace Cursor, PATH của node) |
| `acc hooks probe on\|off` | Trong 24 giờ ghi thêm **tên key** của payload mỗi event (không ghi giá trị) để kiểm chứng Kiro IDE và phát hiện payload đổi |
| `acc hook <target> <native>` | Chạy logic hot path qua CLI, để test tay |
| `acc sessions [--ws] [--target] [--since 7d] [--status] [--no-rules] [--locked] [--json]` | Danh sách phiên |
| `acc sessions show <id> [--json]` | Timeline một phiên |
| `acc sessions ingest` / `acc sessions prune [--all]` | Đẩy spool vào DB / xoá metadata cũ hơn 180 ngày và nội dung cũ hơn 30 ngày (`--all`: xoá hết) |
| `acc workflow status [ws] [--json]` | Stage các feature Spec Kit (lệnh này đã xuất hiện trong mockup `workflow.html`) |
| `acc content on\|off [--workspace <id>]` / `status [--json]` / `purge [--workspace <id>] [--before <date>] --yes` | Công tắc nội dung phiên theo repo, thống kê, xoá nội dung (§8.5) |
| `acc sync --user [--dry-run]` | Cài ở cấp người dùng, một lần cho mọi repo (§Cài đặt cấp người dùng). `acc init` chạy lệnh này trừ khi có `--no-user` |
| `acc db backup [--with-content]` | Sao lưu DB; chỉ chép `content/` khi có cờ |
| `acc telemetry on\|off` | Bật/tắt nhanh (tạo/xoá `~/.acc/telemetry.on`); hook vẫn cài nhưng không ghi gì |

`acc doctor` thêm: Node có `node:sqlite`; shim đúng phiên bản; hook trùng Cursor ↔ Claude; cảnh báo khi Cursor chỉ cài ở user scope (phiên vẫn được ghi, nhưng hook re-sync chỉ nằm trong file của repo).

---

## 12. MCP bổ sung (`@acc/mcp`)

- **Ghi `mcp_calls`** cho mọi tool ACC: ts, tool, tên key tham số, artifact id trả về (rule/skill id), `clientInfo.name/version` từ `initialize`, workspace (từ `cwd` của process, hoặc MCP roots nếu client hỗ trợ; client nào hỗ trợ roots: **[chưa kiểm chứng]**), thời gian xử lý. Ghi thẳng DB vì server là process sống lâu, không phải hot path.
- **Tool mới `workflow_status`** (read-only): trả stage feature Spec Kit hiện tại của repo (theo nhánh git) để skill `/speckit-*` biết đang ở bước nào.
- Không thêm tool để agent "tự khai báo phiên": không đáng tin và tốn token.
- Kết quả `get_rules` giữ `rulesVersion` (đã có) để phiên biết bản rules đã nhận.

---

## 13. Spec Kit: suy ra stage

Đọc `specs/<feature>/` của từng workspace (bị ẩn khỏi git theo T1 nhưng vẫn nằm trên đĩa), cache theo mtime.

| Stage | Điều kiện (dựa trên file Spec Kit sinh ra) |
|---|---|
| `specify` | có `spec.md` |
| `clarify` | `spec.md` có mục Clarifications **[tên heading chính xác cần đọc template của preset `team-fe`]** |
| `plan` | có `plan.md` (thường kèm `research.md`, `data-model.md`, `contracts/`) |
| `tasks` | có `tasks.md`, chưa task nào xong |
| `implement` | `tasks.md` có dòng `- [X]`/`- [x]` nhưng chưa xong hết (đếm `- [ ]` và `- [x]` giống lệnh implement của Spec Kit) |
| `converge` | `tasks.md` có mục `## Phase N: Convergence` (lệnh `/speckit-converge` chỉ append mục này) |
| `done` | mọi task đã tick và lần converge cuối không thêm task |

- Phiên liên quan: phiên có `specFeature` trùng feature, hoặc sửa file trong `specs/<feature>/`.
- Kiro spec (`.kiro/specs/*`, giữ song song theo T5) hiện ở tab riêng, stage theo `requirements.md`/`design.md`/`tasks.md` + event `PostTaskExec`.
- `checklists/` của Spec Kit **không** tính là task (template ghi rõ `[x]` trong checklist không có nghĩa là đã làm xong).

---

## 14. Dashboard

### 14.1 Phần dễ dùng: đã hoãn
Nhãn bằng lời thường, thẻ "Next steps" và checklist bắt đầu được anh hoãn ngày 25/11 (A10, *deferred by owner 25/11*). Các trang Phase 1 dưới đây không phụ thuộc phần này: việc cần chú ý (sửa file bị khoá, phiên không lấy rules, hooks chưa báo, Codex cần trust) hiện ngay trên trang Agent sessions (dải KPI + bộ lọc) và trong `acc hooks status`. Khi làm lại phần dễ dùng, các mục này có thể đưa thêm vào thẻ "Next steps".

### 14.2 Agent sessions: `/sessions` (nhóm Monitor, ngay dưới Overview)
- Nhãn: "Agent sessions" / "Phiên làm việc của AI". Tooltip: "Mỗi lần anh mở một chat với AI trong một repo".
- Dải KPI: phiên hôm nay · % phiên có lấy rules · phiên sửa file bị khoá · tool call lỗi.
- Bộ lọc: repo, công cụ AI, trạng thái, khoảng thời gian, "Không lấy rules", "Sửa file bị khoá". Bộ lọc lưu vào URL.
- Cột: công cụ (icon lucide + tên), repo, bắt đầu (giờ địa phương), thời lượng, chế độ/model, lượt, tool call, file sửa, **Rules** (`MCP` / `Trong repo` / `Không`), **File bị khoá**, trạng thái (`Running` màu cyan theo palette).
- Trạng thái rỗng: chưa cài hooks → nút "Cài hooks" (hiện lệnh `acc hooks install --all`); đã cài nhưng chưa có event → "Mở một chat trong Cursor hoặc Kiro để thử".
- Dữ liệu đọc qua `lib/sessions.ts` (server, `@acc/db`), bọc `<Suspense>` như các trang Phase 0, không đọc localStorage khi render (dùng `lib/prefs.ts`).

### 14.3 Chi tiết phiên: `/sessions/[id]` (chỉ mở bằng drill-down)
- Header: công cụ, repo, nhánh git, feature Spec Kit (link sang Workflow), bắt đầu/kết thúc, lý do kết thúc, model, chế độ, bản rules.
- Thẻ **Tuân thủ**: nguồn rules (+ danh sách rule id đã nhận nếu ghép được `mcp_calls`), file bị khoá đã sửa, file managed bị sửa → link sang tab Drift.
- **Timeline**: dùng lại kiểu dòng trong `agent-console.html` (Tool call / File edit / Subagent / Compact), **bỏ phần lời agent và diff** vì không lưu; file edit chỉ hiện `+N −M` khi có. Nhóm theo lượt.
- Danh sách file đã đụng: đường dẫn, số lần sửa, managed/locked.
- Bảng event (đã lọc) để debug, thu gọn mặc định.
- Badge "Phiên suy ra" khi `inferred`.

### 14.4 Mockup Kiro phải vẽ thêm
1. **`docs/design/mockups/sessions.html`** (mới): trang danh sách như §14.2, gồm trạng thái rỗng, trạng thái "hooks chưa báo", bản VI.
2. **`docs/design/mockups/session-detail.html`** (mới): như §14.3, dùng lại khối timeline của `agent-console.html`.
3. **Sửa `workflow.html`**: bỏ nút "New run (later phase)"; pipeline theo stage §13 (specify → clarify → plan → tasks → implement → converge → done); thanh tiến độ task; cột "Sessions" thay cho danh sách lần chạy; ghi chú "Read from specs/* and agent sessions".
4. Thêm mục "Agent sessions" vào sidebar trong `shell.js` (nhóm Monitor) và vào `index.html`.

`agents.html` (cấu hình vai trò subagent) và `agent-console.html` (chạy agent) **giữ nguyên, ngoài phạm vi**.

### 14.5 Workflow: `/workflow`
- Chọn repo (mặc định repo có hoạt động gần nhất). Bảng feature: tên, stage (pipeline), task xong/tổng, phiên gần nhất, công cụ AI đã dùng, cập nhật lần cuối.
- Bấm vào feature → panel: artifact đang có (spec/plan/tasks…), danh sách phiên liên quan (link `/sessions/[id]`).
- Không có nút chạy workflow (ngoài phạm vi).

---

## 15. Phase 1 dùng lại Phase 0 thế nào
| Phase 0 | Phase 1 dùng để |
|---|---|
| `managed_files` (hash, status) | Biết file agent sửa có phải file managed/locked không |
| `drift_events` | Thêm `detected_by = 'agent-session'` + `session_id` → tab Drift link ngược về phiên |
| `sync_runs` | Gắn `rules_version` cho phiên |
| `workspaces` + path | Map `cwd`/`workspace_roots` → repo |
| Adapter `render()` + merge JSON | Render hook telemetry (sau khi sửa §6) |
| `hooks-runtime/resync.js` | Giữ nguyên, entry riêng trên `sessionStart` |
| MCP server `@acc/mcp` | Ghi `mcp_calls`, thêm `workflow_status` |
| `acc speckit status` | Dùng chung parser `specs/*` với trang Workflow |
| Bảng `agent_sessions`/`agent_events` dự kiến ở §13.2 Phase 0 (P2) | Làm thật ở Phase 1, schema mở rộng ở §8.1 |

---

## 16. Dogfood (1–2 tuần)

### 16.1 Chuẩn bị máy (macOS, một lần)
```bash
cd ~/Personal/agent-control-center && git pull && pnpm install && pnpm build
pnpm --filter @acc/cli link --global        # hoặc: alias acc="node ~/Personal/agent-control-center/packages/cli/bin/acc.js"
node -e "require('node:sqlite')"            # cần Node ≥ 22.13 / 24
acc init                                    # tạo ~/.acc/machine.yaml, ~/.acc/acc.db nếu chưa có
acc doctor
mkdir -p ~/.acc/backup
```

### 16.2 Từng repo
Đường dẫn dưới đây là ví dụ, thay bằng nơi anh clone thật.

**a) `shop-web`** (Spec Kit, specs 004/005/006; `.cursor/hooks.json` có sẵn `sessionStart`, `beforeSubmitPrompt`, `preToolUse` allowlist; 5 file AI-config đã commit)
```bash
R=~/code/shop-web
cp $R/.cursor/hooks.json ~/.acc/backup/d2c.cursor.hooks.json   # sao lưu hook của anh
git -C $R ls-files .cursor .kiro .claude .codex                # file nào đã bị track
# Thêm repo ở Dashboard › Workspaces › Add workspace (hoặc để lệnh sync bên dưới đăng ký repo)
acc sync shop-web --dry-run && acc sync shop-web
acc hooks install shop-web --dry-run                      # kiểm tra: 3 hook của anh vẫn còn, ACC chỉ nối thêm
acc hooks install shop-web
diff <(jq -S . ~/.acc/backup/d2c.cursor.hooks.json) <(jq -S . $R/.cursor/hooks.json)
git -C $R status --short                                       # phải sạch
```
Thử: mở Cursor, chat "đọc README rồi tóm tắt", rồi `acc sessions --ws shop-web`. Chạy `/speckit-tasks` trên feature 006 rồi `acc workflow status shop-web`.

**b) `shop-web-global`** (Spec Kit, 0 file AI-config trong git, multi-tenant)
```bash
R=~/code/shop-web-global
# Thêm repo ở Dashboard › Workspaces › Add workspace (hoặc để lệnh sync bên dưới đăng ký repo)
acc sync shop-web-global && acc hooks install shop-web-global
git -C $R status --short
```
Thử bằng **Cursor CLI** ở chế độ tương tác (không dùng `-p`, vì `-p` chưa chạy `stop`): `cd $R && agent`, hỏi "list the apps in this monorepo", thoát.

**c) `admin-portal`** (Spec Kit 0.12, Kiro IDE; thêm ngày 27/11/2026 sau khi theo dõi một phiên Kiro thật)
```bash
R=~/Development/admin-portal
# Thêm repo ở Dashboard › Workspaces › Add workspace (hoặc để lệnh sync bên dưới đăng ký repo)
acc sync admin-portal && acc hooks install admin-portal
git -C $R status --short
```
Thử: chat một task ngắn trong Kiro, rồi `acc sessions --ws admin-portal`. Mỗi lần gọi shell chỉ ra một sự kiện `shell.exec` (lệnh đầu của chuỗi), và một lần ghi file chỉ tính một lần sửa.

**d) `agent-control-center`** (repo của ACC, dùng Kiro CLI, Kiro IDE và Cursor; thêm 27/11/2026)
```bash
R=~/Personal/agent-control-center
acc sync $R && acc hooks install agent-control-center
acc sessions --ws agent-control-center
```
Thử: làm một việc ngắn bằng Kiro CLI rồi một việc bằng Kiro IDE trên cùng nhánh; bản bàn giao phải ghi "Kiro IDE + Kiro CLI" và file nào do phiên nào sửa.

### 16.3 Mỗi ngày
- Sáng: mở Agent sessions, lọc "Sửa file bị khoá" và "Không lấy rules"; chạy `acc hooks status` nếu thấy phiên bị thiếu.
- Ghi chỗ vướng vào `docs/dogfood-log.md` (ngày, repo, tool, chuyện gì, mức khó chịu 1–3).
- Cuối ngày 1: `acc hooks probe off`, dùng danh sách key thu được để viết normalizer Kiro IDE (commit `fix: Map Kiro IDE payload fields`).

### 16.4 Số liệu và tiêu chí xong
Số đo đầu tiên (06/12/2026) và việc còn lại: `docs/dogfood-log.md`.

| Chỉ số | Ngưỡng |
|---|---|
| Phiên ghi được / phiên anh nhớ đã mở (đếm tay 3 ngày) | ≥ 90% với Cursor và Kiro CLI; Kiro IDE ghi lại kết quả thật |
| p95 thời gian hook (`hook_health.p95Ms`) | < 50 ms |
| Hành động agent bị chặn hoặc chậm thấy rõ do ACC | 0 |
| Prompt/code/sentinel trong DB (`acc db export` + grep) | 0 |
| Hook của anh bị mất sau `acc sync` / `acc hooks install` | 0 |
| Số lần anh mở Agent sessions/Workflow mỗi tuần | ≥ 3; thấp hơn thì xem lại giá trị trước khi làm Phase 2 |

---

## 17. Milestones (mỗi mục ~1 commit; Conventional Commits, subject Sentence case)

| M | Ngày | Commit |
|---|---|---|
| M0 | 1 | `fix: Render Cursor hooks with version and append merge` · `fix: Use PascalCase triggers for Kiro hooks` · `fix: Render Claude Code and Codex hooks in matcher group format` · `test: Snapshot hook files against documented examples` |
| M1 | 2 | `feat: Add canonical agent event types` · `feat: Add hook spool writer with fail-open timeout` · `feat: Normalize Cursor hook payloads` · `feat: Normalize Claude Code and Codex hook payloads` · `feat: Normalize Kiro hook payloads` · `test: Enforce redaction with sentinel payloads` · `perf: Benchmark hook hot path in CI` |
| M2 | 1,5 | `feat: Add agent session tables` · `feat: Ingest hook spool into sessions` · `feat: Derive rules and locked file events` · `feat: Prune telemetry by retention` |
| M3 | 1,5 | `feat: Render telemetry hooks per adapter` · `feat: Add acc hooks install, uninstall and status` · `feat: Add hook payload probe` · (sau probe) `fix: Map Kiro IDE payload fields` |
| M4 | 1 | `feat: Log MCP calls with client info` · `feat: Match MCP calls to agent sessions` · `feat: Add workflow_status MCP tool` |
| M5 | 0,5 | `feat: Add acc sessions commands` · `feat: Add acc workflow status` |
| M6 | 1 | `feat: Derive Spec Kit feature stages` · `test: Cover Spec Kit stage fixtures` |
| M7 | 3 (Kiro) | `docs: Add agent sessions mockups` · `feat: Add agent sessions list page` · `feat: Add agent session detail page` · `feat: Add workflow page` |
| M8 | 1–2 tuần | Dogfood + các commit `fix:` theo log |

Thứ tự bắt buộc: M0 → M1 → M2 → M3, rồi **bắt đầu dogfood ngay** (chỉ cần `acc sessions` để xem). M4–M7 làm song song trong lúc dogfood. M7 chờ anh duyệt mockup `sessions.html`/`session-detail.html` trước khi code.

---

## 18. Kế hoạch test

- **Fixture payload** cho từng (tool, event), chép từ ví dụ trong docs (ghi URL + ngày đọc trong file fixture). Kiro IDE: fixture từ probe.
- **Normalizer (unit):** đúng `type`, `sessionKey`, path tương đối, nhóm tool, đếm dòng từ `edits`, parse header `apply_patch` (`*** Update File:` / `*** Add File:` / `*** Delete File:`), path Windows có `\`.
- **Redaction (property test):** bơm `ACC_SECRET_SENTINEL` vào mọi field cấm (§8.4), chạy hot path + ingest, grep spool và DB phải ra 0. Lệnh shell có token (`curl -H "Authorization: Bearer …"`) chỉ còn `curl`.
- **Fail-open:** stdin rỗng, JSON hỏng, stdin không đóng (phải thoát < 350 ms), HOME chỉ đọc, đĩa đầy (mock), DB bị khoá, shim cũ hơn CLI → luôn exit 0, stdout đúng hợp đồng.
- **Hợp đồng stdout (snapshot):** Cursor `{}` mọi event; Codex `Stop` `{}`; Kiro, Claude và các event Codex khác: rỗng.
- **Perf:** benchmark 200 lần trong CI ma trận `ubuntu`, `macos`, `windows`: p95 < 50 ms (macOS/Linux), < 80 ms (Windows); fail CI nếu chậm hơn mốc 20%.
- **Merge/install:** file có sẵn hook của anh (fixture lấy từ d2c) → sau install vẫn đủ, ACC nối cuối; chạy 2 lần không đổi; uninstall trả lại đúng file gốc; file bị git track → không sửa, chuyển user scope.
- **Trùng lặp:** payload Claude có `cursor_version` bị bỏ; Cursor `postToolUse` `MCP:*` bị bỏ; `tool_use_id` trùng bị bỏ.
- **Retention:** dữ liệu 179 ngày còn, 181 ngày bị xoá; prune chạy theo lô; DB giảm dung lượng sau vacuum.
- **Ingest:** phiên suy ra theo khoảng lặng; trạng thái running/idle/ended; ghép `mcp_calls` ±5 s; sửa file locked tạo `drift_events`.
- **Spec Kit:** fixture `specs/` cho từng stage, có cả checklist (không được tính).
- **Web:** `/sessions`, `/sessions/[id]`, `/workflow` render với DB mẫu; không có hydration warning; Suspense đúng như Phase 0; lint + test + build pass.
- **Thủ công (trước dogfood):** Cursor IDE, Cursor CLI (tương tác và `-p`), Kiro IDE, Kiro CLI V3, (Claude Code, Codex nếu bật). Mỗi tool một phiên: có `session.start`, ≥1 `tool.call`, ≥1 `file.edit`, ≥1 `get_rules`, kết thúc đúng.

---

## 19. Câu hỏi mở và rủi ro

### 19.1 Cần anh quyết
Đã chốt ngày 25/11 và chuyển lên §2.1: scope cài hook (A11), không hiện token/chi phí (A12), giữ dữ liệu 180 ngày (A13). Còn lại:
1. **Mức riêng tư (P3):** lưu đường dẫn file tương đối + tên chương trình shell (kèm subcommand trong allowlist) có ổn không? Khi lên team (Phase 2), phần nào được gửi đi sẽ hỏi lại.
2. Bật Claude Code/Codex trong dogfood, hay chỉ Cursor + Kiro (P5)?

### 19.2 Rủi ro
| Rủi ro | Mức | Giảm thiểu |
|---|---|---|
| **Payload hook đổi** (Cursor/Kiro/Claude ra bản mới liên tục) | Cao | Normalizer chịu được field thiếu/thừa; `hook_health.lastProblem` khi thiếu field bắt buộc; bật lại probe được; fixture ghi phiên bản |
| **Kiro IDE thiếu dữ liệu** (session id, path, SessionEnd) | Cao | Probe ngày 1; phiên suy ra; UI ghi rõ "ước lượng" |
| **Làm mất hook của anh** khi merge | Đã xảy ra trong code Phase 0 (§6) | M0 + test merge với fixture thật của d2c, sao lưu trước khi cài |
| **Hook làm chậm agent** | Trung bình | Hot path không mở DB, không import nặng; `async` ở Claude/Codex; benchmark CI; `acc telemetry off` tắt ngay |
| **Hook chặn agent** do output sai | Thấp | Không đăng ký permission hook nào; luôn exit 0; snapshot stdout |
| **Ghi trùng** Cursor ↔ Claude | Trung bình | Bỏ theo `cursor_version` (§9.5) |
| **Codex trust** gây phiền | Thấp | Lệnh cố định, trust một lần; `status` nhắc |
| **ToS / điều khoản** | Thấp | Chỉ dùng hook có trong docs chính thức; không đọc transcript, DB nội bộ, hay API riêng; dữ liệu ở máy anh. Trước Phase 2 (gửi về center, dùng trong team công ty) cần xem lại chính sách công ty về thu thập hoạt động của dev |
| **Cài ở cấp máy làm bắt được agent ở repo cá nhân** (fallback của A11) | Thấp | Ingest bỏ ngay event từ repo chưa đăng ký, không lưu đường dẫn; chỉ cài cấp máy cho đúng tool có file bị track |
| **PATH của node** khi mở app từ Dock | Trung bình | Ghi đường dẫn tuyệt đối của node khi cần; `acc doctor` |
| Cursor CLI headless không chạy `stop` | Thấp | Phiên `-p` đóng theo `sessionEnd` hoặc idle |
| Multi-root workspace / git worktree | Thấp | Map theo `workspace_roots[0]`, đọc `.git` của worktree; có test |
| Bản clone trên box chưa phải main mới nhất | Thấp | Spec viết trên `e50a921`; main có thêm `e9ef209` (sửa hydration, lồng `<button>`), không ảnh hưởng phần hooks/DB |

---

## Tham khảo (đọc 25/11/2026)
- Cursor: Hooks https://cursor.com/docs/agent/hooks · Third Party Hooks https://cursor.com/docs/reference/third-party-hooks · CLI changelog https://cursor.com/docs/cli/changelog · Forum (CLI user hooks, headless) https://forum.cursor.com/t/cursor-cli-2026-11-05-macos-user-level-cursor-hooks-json-is-never-loaded-project-level-cursor-hooks-json-works/177989
- Kiro: Hooks https://kiro.dev/docs/hooks/ (15/11/2026) · Types https://kiro.dev/docs/hooks/types/ · Actions https://kiro.dev/docs/hooks/actions/ (10/10/2026) · IDE 1.0 hooks https://kiro.dev/docs/ide/whats-new-v1/hooks/ · CLI V3 migration https://kiro.dev/docs/cli/v3/hooks-migration/
- Claude Code: Hooks https://code.claude.com/docs/en/hooks · Monitoring (OTel) https://code.claude.com/docs/en/monitoring-usage · Statusline https://code.claude.com/docs/en/statusline
- Codex: Hooks https://developers.openai.com/codex/hooks
- Spec Kit: https://github.com/github/spec-kit · `templates/commands/tasks.md`, `implement.md`, `converge.md`
- MCP (initialize/clientInfo, roots): https://modelcontextprotocol.io/specification

## Cài đặt cấp người dùng

Một lần cài trong thư mục home cho mọi repo, Cursor và Kiro (`acc sync --user`, `acc init` tự chạy):

- **MCP:** một mục `agent-control-center` (tên cũ `acc`) trong `~/.cursor/mcp.json` và `~/.kiro/settings/mcp.json`, lệnh `acc mcp serve` không có `--workspace`. Server tự xác định repo cho từng request: MCP `roots` (nếu client gửi) → cwd của process → thư mục gốc git. Không có repo git: chỉ nội dung toàn cục, `resume_context` trả `found: false`. Repo tắt handoff (`acc handoff off`): mọi tool trả rỗng. Repo chưa từng sync được đăng ký tự động từ thư mục gốc git (không ghi gì vào repo); git worktree dùng workspace của checkout chính.
- **Hook:** telemetry hook ở `~/.cursor/hooks.json`, `~/.kiro/hooks/acc-telemetry.json` và agent kiro-cli đã chọn. Hook re-sync chỉ ở cấp workspace.
- **Rule:** `session-handoff` toàn cục (`~/.kiro/steering/acc-session-handoff.md`, skill `~/.cursor/skills/acc-session-handoff/SKILL.md`).
- **Ưu tiên:** cài ở cấp workspace vẫn chạy và thắng cấp người dùng cho repo đó (cùng key, cấu hình workspace ghi đè). `acc sync` xoá mục `acc` cũ khỏi file MCP, giữ bản sao `<file>.acc-bak`, không ghi lại file khi nội dung không đổi.
- **Mặc định:** ghi nhận mọi repo; tự đưa handoff vào phiên chỉ cho 4 repo chính (`shop-web`, `shop-web-global`, `admin-portal`, `agent-control-center`), repo khác bật trong Settings.
- **Không ghi trùng:** hook cấp người dùng và cấp workspace có thể cùng chạy; sự kiện vòng đời (`session.start/end`, `turn.start/stop`, `context.compact`) cùng phiên, cùng hook, cách nhau ≤ 2 s chỉ tính một lần khi ingest.
