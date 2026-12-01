# Agent Control Center (ACC) — Spec Phase 0: Rules-as-code + `acc` CLI (adapter cắm thêm được)

> Trạng thái: Draft v0.5 · 25/11/2026 · Owner: Thiên
> v0.5: đổi tên thành **agent-control-center (ACC)**, package `@acc/*`, CLI `acc`; thêm **DB local SQLite + Drizzle** (§13); **ACC MCP server là nguồn sự thật** theo mô hình hybrid + chống sửa tay (§9); FE **Next.js App Router + Shadcn + Animate UI** (§14); cấu trúc monorepo cuối (§4.1).
> v0.4: thêm roadmap **Team Center** (§18) và chốt tạm các quyết định còn mở (§17). Bản trước: `spec-phase0.v0.3.md`.
> v0.3 cập nhật theo trả lời của anh: rules để chung repo `agent-control-center`; thêm Spec Kit end-to-end; thêm adapter Claude Code + Codex; đánh giá MCP; làm rõ chế độ phân phối (commit hay không) và phạm vi (repo hay toàn máy); hiện trạng sử dụng lấy từ báo cáo AI Report; hỗ trợ macOS + Windows.
> Phạm vi: **dùng cá nhân trước**, data model đã chừa sẵn multi-member. **Không** làm tính năng team trong Phase 0.
> Effort: 1 người. Phase 0a ~10 ngày + Phase 0b ~4 ngày (xem §15).
> Các bản trước: `spec-phase0.v0.2.md` … `spec-phase0.v0.4.md`.

---

## Trạng thái triển khai

Phase 0a và 0b đã có đường chính. Các mục chưa đánh dấu vẫn là phần còn lại của spec, không chặn sync, dashboard, hay MCP stdio.

- [x] `@acc/core` schema, loader `registry/`, hash, `acc lint`
- [x] `@acc/db` SQLite (`node:sqlite`) + Drizzle, FTS5 cho search
- [x] Adapter Cursor, Kiro, AGENTS.md, Claude Code, Codex; merge MCP/hooks
- [x] `acc init`, `acc sync` (`--dry-run`, `--quiet`), `acc status`, `acc restore`, `acc doctor`
- [x] `delivery: local` (git exclude) và `delivery: commit`; scope `user`
- [x] Dashboard: workspaces, drift, sync/restore trên 127.0.0.1, registry, integrations, system
- [x] `@acc/mcp` stdio: `get_rules`, `get_skill`, `search`, `list_prompts`, `get_prompt`, MCP prompts
- [x] Hybrid bootstrap rule + đăng ký MCP server `acc`
- [x] Hook `sessionStart` chạy resync và khôi phục file locked
- [x] `acc db` (path/migrate/backup/reset), `acc rule/skill/agent new`, `acc target`, `acc release`
- [x] `acc speckit status/install` (in hướng dẫn khi máy không có `specify`)
- [x] MCP resources `acc://rules`, `acc://skills`, `acc://constitution`; tools `sync_status`, `get_workflow`, `get_constitution`
- [x] Bảng `drift_events` (phát hiện và khôi phục), hiện trên Activity và repo detail
- [ ] Team Center, MCP HTTP, telemetry Phase 2

## 0. Tóm tắt

1. **Một nguồn duy nhất** (repo `agent-control-center`) chứa các *artifact* viết ở dạng trung lập với tool: **rules**, **skills/workflows**, **agent profiles**, **MCP servers**, **Spec Kit preset**, và cấu hình **hooks**.
2. **CLI `acc`** (TypeScript/Node, chạy được trên macOS và Windows) render các artifact qua **target adapter** ra đúng format từng tool, rồi áp vào từng repo trên từng máy.
3. **Không hard-code agent nào.** Cursor, Kiro, AGENTS.md, Claude Code, Codex đều chỉ là adapter built-in. Thêm/xoá bằng `acc target add/remove`. Adapter tự viết load được từ file local hoặc npm.
4. **Mặc định phân phối riêng tư** (`delivery: local`): file sinh ra **không commit**, được ẩn khỏi git bằng `.git/info/exclude`. Cách này khớp với việc anh đang gửi rules riêng (§5).
5. **Spec Kit không bị viết lại.** ACC quản lý phiên bản `specify`, preset riêng (constitution và templates theo stack của anh), danh sách integration theo target đang bật, rồi gọi `specify` để sinh lệnh/skill cho từng agent (§8).
6. **ACC MCP server (`@acc/mcp`) là nguồn sự thật cho nội dung** (rules, skills, prompts). Repo đích chỉ giữ phần tối thiểu: một **bootstrap rule mỏng**, các **rule always-on quan trọng**, **cấu hình MCP** và **hooks** (§9). Chạy local (stdio) khi anh dùng một mình, HTTP khi lên Team Center.
6b. **DB local SQLite** `~/.acc/acc.db` (Drizzle ORM) lưu trạng thái và metadata. **Nội dung rules/skills vẫn là Markdown trong git** (§13).
6c. **Dashboard `@acc/web`**: Next.js App Router + Shadcn + Animate UI; route handler đọc SQLite (§14).
7a. **Roadmap Team Center** (§18, sau Phase 1–2): center nội bộ cho team, rules nhiều tầng, ACC MCP server, API manifest, contract registry, MFE manifest. Các quyết định còn mở đã được tạm chốt ở §17.
7. Mỗi lần sync ghi **lịch sử, hash, lock vào DB** (không để file lock trong repo), làm dữ liệu cho dashboard và phát hiện drift. Adapter có **hooks capability** cho telemetry ở Phase 2.

---

## 1. Hiện trạng của anh (từ báo cáo "AI Report", dữ liệu git + Cursor/Kiro trên Mac)

> Chỉ ghi những gì báo cáo có. Nguồn: canvas AI Report (dữ liệu tới 23/11/2026).

| Hạng mục | Cursor | Kiro |
|---|---|---|
| Vai trò | Công cụ code hằng ngày. 467 phiên (agent 343, chat 118, plan 5). 53 phiên Cursor CLI. 52 file plan trong `~/.cursor/plans` | Dùng cho spec, hook review và workflow nhiều bước. 284 phiên IDE, 42 phiên CLI |
| Rules / steering | `.cursor/rules`: web-infra 4, d2c 3, app-global 2, seller 1, opsdesk 1 | `.kiro/steering`: web-infra 6, checkout 4, d2c 3, seller 1, opsdesk 1 (+40 file ds-reference). **Steering toàn cục: trống** |
| Skills | **SKILL.md, chủ yếu sinh từ Speckit**: d2c 80, app-global 80, opsdesk 20, seller 10, PIM 10 | Powers/skills: figma, superpowers, archify, turborepo, next-browser, find-skills |
| Spec | **Spec Kit (`.specify`)** ở d2c, app-global, seller, PIM, opsdesk; specs 004/005/006 ở d2c; có security-review của `.specify` | 10 spec Kiro (Affly 5, web-infra 3, checkout 1, family-expense 1) |
| Hooks | `hooks.json` ở d2c, app-global: `sessionStart`, `beforeSubmitPrompt`, `preToolUse` (allowlist) | `auth-code-review`, `auth-new-file-review` (web-infra) |
| MCP | Chrome DevTools, Playwright, codegraph, Figma | codegraph, figma |
| Multi-agent | 122 subagent (explore 75, general-purpose 42) | 5 workflow plan→code→review→finalize; vòng review nhiều agent qua CLI; KiroCrew đã cài nhưng chưa dùng |
| Prompt | `.cursor/prompts/daily-report-genegrate.md` | — |
| Quyền | — | `permissions.yaml` cho phép sẵn `rm *`, `curl *`, `NODE_TLS_REJECT_UNAUTHORIZED=0 *` |
| Git | Thư mục làm việc có cấu hình AI nhưng **0 file AI-config trong git** ở app-global, seller, PIM. Ngoại lệ: d2c có 5 file, web-infra có 24 file đã commit | |

Những khoảng trống báo cáo nêu: rules gửi riêng nên khó quản lý phiên bản; steering mỗi repo một kiểu; không biết member đang dùng bản rules nào; hook review mới có cho phần auth.

**Hệ quả cho thiết kế (đã áp vào spec):**
- Artifact cần quản lý **không chỉ rules**: phải có **skills** (Spec Kit sinh ra rất nhiều), **Spec Kit preset**, **workflows** plan→code→review→finalize, **hooks** (policy + review), **MCP** (4 server), **prompt** (chuyển thành skill).
- Template built-in đầu tiên: `nextjs`, `react`, `graphql-apollo`, `tanstack-query`, `turborepo-di`, `tailwind-shadcn`, `security`, `auth-review`, cùng `workflows/{plan,implement,review,finalize}` và skill `daily-report`.
- `delivery: local` là mặc định. **Phát hiện file đã được track** (như d2c, web-infra) để không ghi đè hay ẩn nhầm.
- `acc lint` cảnh báo quyền nguy hiểm (`rm *`, tắt TLS) trong cấu hình của tool.
- Steering toàn cục đang trống, nên chưa cần đẩy nhiều thứ lên cấp máy (§6).

---

## 2. Format chính thức đã kiểm chứng (25/11/2026)

### 2.1 Cursor
- **Rules** (https://cursor.com/docs/context/rules): `.cursor/rules/**/*.mdc`, bắt buộc đuôi `.mdc`. Frontmatter `description`, `globs` (chuỗi, ngăn bằng dấu phẩy), `alwaysApply`. Có 4 kiểu: Always, Apply Intelligently, Specific Files, Manual (`@rule`). Cursor đọc cả `AGENTS.md` (root và nested). User Rules nằm trong phần cài đặt, **không có dạng file**.
- **Skills** (https://cursor.com/docs/context/skills): thư mục chứa `SKILL.md`. Project: `.agents/skills/`, `.cursor/skills/`. User: `~/.agents/skills/`, `~/.cursor/skills/`. Cursor cũng đọc `.claude/skills/`, `.codex/skills/` và bản `~/` tương ứng.
- **Hooks** (https://cursor.com/docs/agent/hooks): `.cursor/hooks.json` / `~/.cursor/hooks.json`, `{ "version": 1, "hooks": { "<event>": [{ "command" }] } }`. Có hook command và hook prompt (tốn LLM). Permission hooks trả JSON sai thì **chặn** action. Trên Windows, lệnh hook chạy qua **PowerShell**.
- **MCP** (https://cursor.com/docs/context/mcp): `.cursor/mcp.json` (project), `~/.cursor/mcp.json` (global). Cloud Agents không đọc file `~/`.

### 2.2 Kiro
- **Steering** (https://kiro.dev/docs/steering/): `.kiro/steering/*.md`, global `~/.kiro/steering/`. Frontmatter phải ở **dòng đầu file**. `inclusion: always | fileMatch (fileMatchPattern) | manual | auto (name + description)`. Tham chiếu file: `#[[file:path]]`. Kiro đọc `AGENTS.md` (luôn nạp). Custom agent phải khai báo `resources` thì mới nạp steering.
- **Hooks** (https://kiro.dev/docs/hooks/, /hooks/types/, /hooks/actions/): `.kiro/hooks/*.json`, `{ "version": "v1", "hooks": [{ name, trigger, matcher?, action: { type: "command"|"agent" } }] }`. Action `agent` tốn credit. ⚠️ Command thoát exit 0 thì **stdout đi thẳng vào context của agent**.
- **MCP** (https://kiro.dev/docs/mcp/configuration/): `.kiro/settings/mcp.json`, `~/.kiro/settings/mcp.json`, `{ "mcpServers": { name: { command, args, env, disabled, autoApprove, disabledTools } | { url, headers, … } } }`. Biến môi trường viết `${VAR}`. Workspace ghi đè user.

### 2.3 Claude Code
- **Memory/rules** (https://code.claude.com/docs/en/memory):
  - `./CLAUDE.md` hoặc `./.claude/CLAUDE.md` (project), `~/.claude/CLAUDE.md` (user), `./CLAUDE.local.md` (riêng tư, gitignore).
  - Import file bằng `@path`.
  - `.claude/rules/**/*.md`: không frontmatter thì luôn nạp; frontmatter `paths: [glob]` thì chỉ nạp khi đụng file khớp. User rules ở `~/.claude/rules/`.
  - Claude **chỉ đọc `AGENTS.md` khi không có `CLAUDE.md`**. Nếu có `CLAUDE.md` thì phải import `@AGENTS.md`.
  - Symlink trỏ ra ngoài thư mục dự án bị coi như external import, cần duyệt, và rule có `paths` sẽ không nạp. Network path không được follow.
- **Skills/commands** (https://code.claude.com/docs/en/skills): `.claude/skills/<name>/SKILL.md` (tên thư mục thành `/name`). `.claude/commands/*.md` vẫn chạy nhưng đã gộp vào skills.
- **Subagents** (https://code.claude.com/docs/en/sub-agents): `.claude/agents/*.md` / `~/.claude/agents/`, frontmatter `name`, `description`, `tools`, `model`.
- **Hooks** (https://code.claude.com/docs/en/hooks): đặt trong `~/.claude/settings.json`, `.claude/settings.json` (commit được), `.claude/settings.local.json` (không commit). Event: `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SubagentStop`, `Stop`, …
- **MCP** (https://code.claude.com/docs/en/mcp): `.mcp.json` (project, `mcpServers`), `~/.claude.json` (user/local).

### 2.4 Codex
- **AGENTS.md** (https://developers.openai.com/codex/guides/agents-md):
  - Global: `~/.codex/AGENTS.md` hoặc `AGENTS.override.md` (`CODEX_HOME`).
  - Project: từ git root đi xuống cwd. Ở mỗi thư mục Codex lấy `AGENTS.override.md` nếu có, không thì `AGENTS.md`, không thì fallback; **tối đa 1 file mỗi thư mục**.
  - Giới hạn `project_doc_max_bytes` mặc định **32 KiB**. Codex **không có inclusion mode** theo glob.
- **Skills** (https://developers.openai.com/codex/skills): `.agents/skills/` (repo, quét từ cwd lên root), `$HOME/.agents/skills` (user).
- **Custom prompts** (https://developers.openai.com/codex/custom-prompts): `~/.codex/prompts/*.md` đã **deprecated**, chuyển sang skills. ACC không sinh custom prompt nữa.
- **Hooks** (https://developers.openai.com/codex/hooks): `~/.codex/hooks.json` (Windows: `%USERPROFILE%\.codex\hooks.json`), `.codex/hooks.json` (chỉ project đã trust), hoặc `[hooks]` trong `config.toml`. Event: `SessionStart`, `SessionEnd`, `PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `SubagentStop`, `Stop`, … Hook mới hoặc đã sửa **phải được duyệt trong `/hooks`** mới chạy (trust gắn theo hash). `Stop` bắt buộc trả JSON.
- **MCP** (https://developers.openai.com/codex/mcp): bảng `[mcp_servers.<name>]` trong `~/.codex/config.toml` hoặc `.codex/config.toml` (chỉ project đã trust).

### 2.5 AGENTS.md (https://agents.md/)
Markdown thuần, không có field bắt buộc. Nested trong monorepo thì file gần nhất thắng. Cursor, Kiro, Codex và Claude (khi không có CLAUDE.md) đều đọc.

### 2.6 Spec Kit (https://github.com/github/spec-kit · https://github.github.io/spec-kit/)
- Cài: `uv tool install specify-cli` (cần **Python 3.11+ và uv**), chạy trên Linux/macOS/Windows. Tạo project: `specify init <dir> --integration <key>`.
- Integration key (https://github.github.io/spec-kit/integrations/index.html): `cursor-agent`, `kiro-cli`, `claude`, `codex`, `copilot`, `none`, `generic`, … Có thêm `specify integration install|use|switch|uninstall|status`. Docs khuyến nghị team nhiều agent dùng `--integration none` khi commit, còn mỗi người tự `switch` ở máy mình. **Không sửa tay** command/skill do Spec Kit sinh; mọi tuỳ biến đặt trong preset hoặc project-local override.
- Luồng SDD: `/speckit.constitution → specify → plan → tasks → implement → converge`, kèm clarify/checklist/analyze. Mỗi agent có cú pháp gọi riêng (`/speckit-specify`, `$…`). Có extension `bug`, `assess`.
- **Preset** (https://github.github.io/spec-kit/presets/overview.html): tuỳ biến template/command/script theo priority. Cài local bằng `specify preset add --dev ./my-preset --priority N`. Thứ tự ưu tiên: `.specify/templates/overrides/` > preset > extension > core. Constitution được seed **một lần** vào `.specify/memory/constitution.md`; preset `constitution-sync` cho phép tự refresh khi chưa bị sửa tay. Khi đổi integration, Spec Kit sinh lại command theo preset.
- Có thêm bundle, private catalog, workflow, cài offline. Đủ để làm "preset của team" sau này.

### 2.7 Hệ quả thiết kế
- **AGENTS.md bị nhiều tool cùng đọc.** Adapter `agents-md` mặc định chỉ render overview, commands và index. Codex cần rule đầy đủ thì adapter `codex` ghi vào **`AGENTS.override.md`**: Codex ưu tiên file này, còn theo docs của Cursor/Kiro thì chúng chỉ đọc `AGENTS.md`. *Cần test để chắc Cursor/Kiro bỏ qua file override.*
- **Claude Code:** có `CLAUDE.md` thì không đọc `AGENTS.md`. Adapter `claude-code` sinh rule vào `.claude/rules/` cùng một `CLAUDE.local.md` mỏng chứa `@AGENTS.md`.
- **Skills là định dạng dùng chung** (`SKILL.md`): `.agents/skills/` được Cursor và Codex đọc, `.claude/skills/` được Claude và cả Cursor đọc. Adapter phải **khử trùng lặp** để không render một skill hai lần cho cùng một tool.
- **Không dùng symlink mặc định** (Claude đòi duyệt symlink trỏ ra ngoài; Windows cần quyền). Mặc định **copy**.

---

## 3. Quyết định chính

| # | Quyết định | Lý do |
|---|---|---|
| D1 | Rules và mọi artifact để chung repo `agent-control-center` (Turborepo + pnpm) | Anh đã chốt |
| D2 | Artifact viết ở dạng trung lập (`.md` + frontmatter ACC) | Không khoá vào tool nào |
| D3 | Mọi tool là target adapter; core không biết tool cụ thể | Yêu cầu thêm/xoá agent tự do |
| D4 | Built-in: `cursor`, `kiro`, `agents-md`, `claude-code`, `codex`. Custom: file hoặc npm | Đủ 4 tool anh dùng/muốn dùng |
| D5 | **`delivery: local` mặc định**: không commit, ẩn bằng `.git/info/exclude`. Chế độ `commit` là tuỳ chọn theo workspace | Khớp cách anh đang phân phối riêng (§5) |
| D6 | **Scope mặc định = workspace**. Chỉ artifact đánh dấu `scope: user` mới ghi lên cấp máy (§6) | Ít bất ngờ, dễ gỡ |
| D7 | Lock, lịch sử sync, hash nằm trong **SQLite `~/.acc/acc.db`**. Mode `commit` thêm một marker nhỏ `.acc/marker.json` (rulesVersion + hash tổng) | Mode local không để lại dấu vết trong repo; dashboard query nhanh |
| D8 | Không ghi đè file sửa tay hoặc file đã được git track nếu không có `--force` | An toàn, đúng với d2c/web-infra |
| D9 | Spec Kit: ACC **điều phối** `specify`, không tự render command của Spec Kit | Spec Kit cấm sửa tay; tránh fork |
| D10 | **ACC MCP server là nguồn sự thật cho nội dung**, mô hình hybrid (`contentMode: hybrid`); MCP config sync cùng đợt (Phase 0b) | Anh muốn giảm file trong repo và hạn chế member tự sửa; hooks và rule always-on vẫn phải là file |
| D11 | Mọi script (hook, telemetry) viết bằng **Node**, không viết bash | Chạy được cả macOS và Windows |
| D12 | Mọi entity có `memberId` (`me`) và `machineId` | Lên team không phải migrate |
| D13 | DB: **SQLite + Drizzle ORM**, driver `node:sqlite` (ưu tiên) hoặc `better-sqlite3`; lên Team Center đổi sang **Postgres nội bộ**, dùng cùng schema Drizzle | Một file, không cần server, chạy được macOS và Windows; Drizzle nhẹ, schema bằng TS (Prisma là phương án thay thế) |
| D14 | Tên dự án `agent-control-center`, package `@acc/*`, CLI `acc`, config `acc.config.yaml`, thư mục máy `~/.acc/` | Anh đã chốt |
| D15 | FE: **Next.js App Router** (`@acc/web`) + Shadcn UI + **Animate UI**, chạy local `127.0.0.1` | Anh quen stack; có route handler đọc DB và phục vụ MCP HTTP mà không cần server riêng |

---

## 4. Artifact trung lập

### 4.1 Cấu trúc monorepo `agent-control-center` (bản cuối v0.5)
```
agent-control-center/
├── acc.config.yaml                 # targets, profiles, workspaces, speckit, defaults
├── registry/                       # NGUỒN SỰ THẬT của nội dung (Markdown trong git, review qua PR)
│   ├── rules/<category>/<id>.md
│   ├── skills/<id>/SKILL.md (+ files)   # skill / workflow / prompt cũ
│   ├── prompts/<id>.md             # MCP prompts (slash command)
│   ├── agents/<id>.md              # agent profile (subagent)
│   ├── mcp/servers.yaml            # MCP server dùng chung
│   ├── hooks/                      # hook policy + bootstrap/re-sync (Phase 2: telemetry)
│   ├── bootstrap/                  # bootstrap rule mỏng (template theo adapter)
│   ├── project/ overview.md, commands.md
│   └── speckit/
│       ├── preset/                 # preset Spec Kit team-fe (constitution + templates)
│       └── extensions/security-review/
├── apps/
│   └── web/                        # @acc/web — Next.js App Router + Shadcn + Animate UI (dashboard, route handler, MCP HTTP ở Team Center)
├── packages/
│   ├── core/                       # @acc/core — schema zod, loader, filter/merge tầng, render pipeline, drift, AdapterRegistry
│   ├── db/                         # @acc/db — Drizzle schema + migrations (SQLite; dialect Postgres cho Team Center)
│   ├── cli/                        # @acc/cli — bin `acc`
│   ├── mcp/                        # @acc/mcp — ACC MCP server (stdio + HTTP)
│   ├── adapters/                   # built-in và custom (mỗi adapter một package @acc/adapters-<name>)
│   │   ├── cursor/                 # @acc/adapters-cursor
│   │   ├── kiro/                   # @acc/adapters-kiro
│   │   ├── agents-md/              # @acc/adapters-agents-md
│   │   ├── claude-code/            # @acc/adapters-claude-code
│   │   └── codex/                  # @acc/adapters-codex
│   ├── hooks-runtime/              # @acc/hooks-runtime — script Node cho sessionStart re-sync, telemetry (cross-platform)
│   ├── ui/                         # @acc/ui — component Shadcn + Animate UI dùng chung (tuỳ chọn, tách khi web lớn)
│   └── config/                     # @acc/config — tsconfig, eslint, prettier dùng chung
├── docs/                           # spec, design (Kiro gửi design vào đây trước khi code)
├── turbo.json · pnpm-workspace.yaml · package.json · .gitattributes (eol=lf) · CHANGELOG.md
└── .github/workflows/ci.yml        # ma trận macos-latest + windows-latest
```
Ghi chú: các mục bên dưới vẫn viết `rules/`, `skills/`… để ngắn gọn; path thật là `registry/rules/`, `registry/skills/`…

`registry/` stays at the repo root because it is reviewable content, not a buildable package. A thin `@acc/registry` package may be added later in `packages/` only to version and publish it for Team Center.

### 4.2 Rule (như v0.2, thêm `scope`)
```yaml
---
id: nextjs-app-router
title: Next.js App Router conventions
description: Quy ước Server/Client Components, route handlers, data fetching. Dùng khi tạo/sửa file trong app/.
activation: glob            # always | glob | auto | manual
globs: ["apps/**/app/**/*.{ts,tsx}"]
tags: [nextjs, react]
scope: workspace            # workspace | user  (§6)
critical: false             # true = luôn ghi file kể cả ở contentMode hybrid (§9.2)
locked: false               # true = tầng dưới/overrides không được ghi đè (§9.3)
targets: { include: ["*"], exclude: [] }
priority: 50
overrides: { kiro: { inclusion: auto } }
owner: me
since: 1.0.0
---
```
Placeholder `{{ref "path"}}` được render thành `@path` (Cursor, Claude), `#[[file:path]]` (Kiro) hoặc path trơn.

### 4.3 Skill / workflow
Thư mục chuẩn `SKILL.md`: frontmatter `name`, `description` cùng phần mở rộng của ACC (`tags`, `scope`, `targets`, `invocation: auto|manual`). 5 workflow plan→code→review→finalize và prompt `daily-report` chuyển sang dạng này.

### 4.4 Agent profile
`agents/<id>.md`: `name`, `description`, `tools` (danh sách trung lập: read, grep, edit, shell, web), `model` (gợi ý), body. Adapter nào hỗ trợ subagent mới render (Claude `.claude/agents`; Kiro custom agent cần kiểm chứng format trước, **để Phase 0b**).

### 4.5 MCP server
```yaml
servers:
  chrome-devtools: { command: npx, args: ["-y", "chrome-devtools-mcp@latest"], profiles: [fe-nextjs] }
  playwright:      { command: npx, args: ["-y", "@playwright/mcp@latest"] }
  figma:           { url: "http://127.0.0.1:3845/mcp" }
  codegraph:       { command: "...", env: { TOKEN: "${env:CODEGRAPH_TOKEN}" } }
```
Lệnh và URL của từng server ở trên chỉ là **ví dụ**; khi migrate sẽ lấy giá trị thật từ config hiện có của anh. Secret **chỉ** được viết dạng tham chiếu `${env:NAME}`; adapter tự đổi sang cú pháp của từng tool. `acc lint` báo lỗi nếu thấy secret viết thẳng.

### 4.6 Bảng map activation của rule

| canonical | Cursor | Kiro | Claude Code | Codex | AGENTS.md |
|---|---|---|---|---|---|
| always | `.mdc` `alwaysApply: true` | `inclusion: always` | `.claude/rules/x.md` không frontmatter | section trong `AGENTS.override.md` | chỉ khi có tag `agents-md` hoặc `mode: full` |
| glob | `.mdc` `globs: "a, b"` | `fileMatch` + `fileMatchPattern: [..]` | `.claude/rules/x.md` + `paths: [..]` | section kèm ghi chú "áp dụng cho …" (Codex không lọc theo glob) | `mode: full` |
| auto | `.mdc` + `description` | `inclusion: auto` + `name` + `description` | chuyển thành **skill** `.claude/skills/<id>/SKILL.md` | chuyển thành **skill** `.agents/skills/<id>` | index 1 dòng |
| manual | `.mdc` không description, không globs | `inclusion: manual` | skill (gọi tay `/id`) | skill | — |

Skill: Cursor → `.cursor/skills/` (hoặc `.agents/skills/` nếu đã bật codex, dùng chung để khỏi trùng). Claude → `.claude/skills/`. Codex → `.agents/skills/`. Kiro → steering `inclusion: auto` (khi `invocation: auto`) hoặc `manual`. *Format skill riêng của Kiro (powers) chưa kiểm chứng.*

---

## 5. Có nên commit file AI vào repo dự án không? (`delivery`)

**Vì sao phải quyết:** Cursor, Kiro, Claude, Codex đọc rules từ **file trong repo** (`.cursor/`, `.kiro/`, `.claude/`, `AGENTS.md`…). File đó mà được commit thì **cả team, CI và cloud agent đều thấy**, nhưng đồng thời đổi luôn repo chung của công ty, thường phải được team/lead đồng ý. Không commit thì chỉ máy anh có, nhưng git sẽ hiện chúng là "untracked" nếu không ẩn đi.

| Chế độ | Cách làm | Ưu | Nhược |
|---|---|---|---|
| `commit` | Ghi file và commit như code | Cả team và cloud agent dùng chung; review qua PR | Cần đồng thuận/chính sách; rules cá nhân lộ ra repo chung |
| **`local`** (mặc định) | Ghi file vào repo, thêm pattern vào **`.git/info/exclude`** (giống `.gitignore` nhưng nằm trong `.git/`, **không commit, không ai khác thấy**; https://git-scm.com/docs/gitignore) | Không đụng repo chung; vẫn hoạt động y như commit với IDE/CLI trên máy | Cloud agent không thấy; mỗi clone/worktree mới phải `acc sync`; `git clean -x` sẽ xoá (chạy lại `acc sync` là có lại) |
| `user` (cấp máy) | Ghi vào thư mục home của tool (`~/.kiro/steering`, `~/.claude/rules`…) | Không đụng repo nào | Áp cho **mọi** repo; Cursor không hỗ trợ rule dạng file ở cấp user (§6) |

**Khuyến nghị:** dùng **`local`** cho mọi workspace, đúng như cách anh đang gửi riêng hiện nay. `commit` chỉ bật cho từng repo khi team đã thống nhất. Cụ thể:
- `acc sync` tự thêm và xoá dòng trong `.git/info/exclude` trong một block `# >>> agent-control-center` … `# <<< agent-control-center`.
- Trước khi ghi, ACC kiểm tra `git ls-files`. **File nào đã được track** (như 5 file ở d2c, 24 file ở web-infra) thì ACC **không ghi đè, không exclude**, chỉ báo "tracked – bỏ qua" và gợi ý `--adopt` để ACC quản lý.
- Riêng `.claude/settings.local.json` và `CLAUDE.local.md` là file local theo thiết kế của Claude, rất hợp với mode này.
- Lock/lịch sử nằm trong `~/.acc/acc.db`, repo không có dấu vết nào (mode `commit` mới có `.acc/marker.json`).

---

## 6. Có ghi rules cá nhân lên cấp toàn máy không? (`scope`)

**Nói đơn giản:** mỗi tool có hai nơi đọc rules:
- **Trong repo**: chỉ áp cho repo đó.
- **Trong thư mục home**: áp cho **mọi** repo mở trên máy, kể cả dự án cá nhân như Affly hay wedding-card.

Ghi lên cấp máy thì tiện vì một lần áp mọi nơi. Đổi lại, quy ước của công ty có thể lọt sang dự án cá nhân và ngược lại, và khó biết rule nào đang có hiệu lực.

| Tool | Nơi cấp máy | Ghi chú |
|---|---|---|
| Kiro | `~/.kiro/steering/`, `~/.kiro/settings/mcp.json`, `~/.kiro/hooks/` (CLI V3) | Workspace thắng khi xung đột |
| Claude Code | `~/.claude/CLAUDE.md`, `~/.claude/rules/`, `~/.claude/skills/`, `~/.claude/agents/`, `~/.claude/settings.json` | |
| Codex | `~/.codex/AGENTS.md`, `$HOME/.agents/skills`, `~/.codex/config.toml`, `~/.codex/hooks.json` | |
| Cursor | `~/.cursor/skills/`, `~/.agents/skills/`, `~/.cursor/mcp.json`, `~/.cursor/hooks.json` | **User Rules không có dạng file** (chỉ cài trong UI) nên rule cấp máy cho Cursor phải chuyển thành skill hoặc để ở workspace |

**Khuyến nghị:** mặc định `scope: workspace` cho mọi thứ liên quan tới dự án. Chỉ những thứ **thật sự cá nhân, áp mọi dự án** mới đặt `scope: user`: phong cách trả lời, quy ước commit message, skill `daily-report`, MCP dùng mọi nơi (Figma, Chrome DevTools). Báo cáo cho thấy steering toàn cục của anh đang trống, nên giai đoạn đầu gần như chỉ dùng workspace. `acc status` luôn in rõ rule nào đến từ cấp máy để dễ debug.

---

## 7. Target adapter

### 7.1 Interface (`@acc/core`)
```ts
export const ADAPTER_API_VERSION = 1;

export interface TargetAdapter {
  id: string; displayName: string; apiVersion: 1; version: string;
  optionsSchema?: ZodSchema;
  capabilities: {
    rules: boolean; skills: boolean; agents: boolean; mcp: boolean;
    hooks?: HooksCapability;              // Phase 2
    speckit?: { integrationKey: string }; // vd 'cursor-agent', 'kiro-cli', 'claude', 'codex'
    userScope: Partial<Record<'rules'|'skills'|'agents'|'mcp'|'hooks', boolean>>;
  };
  /** path chuẩn adapter đọc/ghi; core dùng để dedupe skill giữa các adapter */
  readsSkillsFrom?: string[];              // vd cursor: ['.agents/skills','.cursor/skills','.claude/skills']
  managedPaths(ctx: RenderContext): string[];
  render(ctx: RenderContext): OutputFile[] | Promise<OutputFile[]>;
  detect?(root: string): Promise<{ installed: boolean; details?: string }>;
  lintToolConfig?(root: string): Promise<LintIssue[]>; // vd cảnh báo permissions.yaml
}

export interface RenderContext {
  workspace: { id: string; root: string; vars: Record<string,string>; delivery: 'local'|'commit' };
  rules: CanonicalRule[]; skills: CanonicalSkill[]; agents: CanonicalAgent[]; mcp: CanonicalMcpServer[];
  rulesVersion: string; options: Record<string, unknown>;
  platform: 'darwin'|'win32'|'linux'; homeDir: string;
  alreadyEmitted: Set<string>;   // skill đã được adapter khác ghi vào path mà adapter này cũng đọc
}
export interface OutputFile {
  path: string; scope: 'workspace'|'user';
  content: string;
  format: 'text'|'json-merge'|'toml-merge'|'region';  // merge vào file có sẵn hay ghi cả file
}
```
Core lo đọc artifact, lọc, dedupe, ghi file, exclude, lock, drift. **Adapter chỉ là hàm thuần**, dễ test snapshot. File cấu hình dùng chung (`hooks.json`, `mcp.json`, `config.toml`, `AGENTS.md`) được **merge** theo key hoặc region, không ghi đè phần anh tự viết.

### 7.2 Built-in adapters

| Adapter | Rules | Skills | Agents | MCP | Hooks (P2) | Spec Kit key |
|---|---|---|---|---|---|---|
| `cursor` | `.cursor/rules/acc/**/*.mdc` | `.cursor/skills/` (hoặc `.agents/skills/` dùng chung) | — | `.cursor/mcp.json` (merge) | `.cursor/hooks.json` | `cursor-agent` |
| `kiro` | `.kiro/steering/acc-*.md` | → steering auto/manual | Phase 0b (custom agent) | `.kiro/settings/mcp.json` | `.kiro/hooks/acc-*.json` | `kiro-cli` |
| `agents-md` | `AGENTS.md` (overview/full, region `acc:begin/end`) | — | — | — | — | — |
| `claude-code` | `.claude/rules/acc/*.md` + `CLAUDE.local.md` (`@AGENTS.md`) | `.claude/skills/` | `.claude/agents/` | `.mcp.json` (merge) | `.claude/settings.local.json` (local) / `settings.json` (commit) | `claude` |
| `codex` | `AGENTS.override.md` (overview + always/glob, cảnh báo khi gần 32 KiB) | `.agents/skills/` | — | `.codex/config.toml` `[mcp_servers.*]` (project phải được trust) hoặc `~/.codex/config.toml` | `.codex/hooks.json` (phải trust trong `/hooks`) | `codex` |

Lưu ý riêng:
- **Kiro:** frontmatter ở dòng đầu; `auto` bắt buộc có `name` và `description`; telemetry hook không được in stdout.
- **Codex:** `AGENTS.override.md` **thay thế** `AGENTS.md` ở thư mục đó, nên adapter phải tự chép phần overview vào. Nếu repo có sẵn `AGENTS.override.md` viết tay thì ACC dừng và báo.
- **Claude:** đã dùng `CLAUDE.local.md` thì nhớ Claude không còn tự đọc `AGENTS.md`, nên file này luôn chứa `@AGENTS.md`.

### 7.3 Custom adapter
```yaml
targets:
  - { id: copilot, use: ./packages/adapters/copilot }
  - { id: windsurf, use: "npm:@thien/ac-adapter-windsurf@^0.1" }
```
`acc target add <id> --scaffold` sinh skeleton tại `packages/adapters/<id>` (package `@acc/adapters-<id>`) kèm test. Adapter custom là code chạy với quyền của anh: chỉ load từ repo `agent-control-center` (dưới `packages/adapters/<name>`, cùng chỗ với built-in) hoặc package pin version, và phải `--yes` khi thêm.

---

## 8. Spec Kit end-to-end

**Trả lời câu hỏi "build speckit e2e như các workspace hiện tại không?":** **Có**, theo kiểu ACC **quản lý và cài Spec Kit**, không viết lại nó. Spec Kit đã có sẵn cơ chế integration theo agent, preset, extension và constitution, đúng những gì cần để phân phối. Cách làm cụ thể:

1. **Pin phiên bản:** `acc.config.yaml > speckit.version`. `acc doctor` kiểm tra Python 3.11+, `uv`, `specify --version` trên cả macOS và Windows.
2. **Preset riêng** `speckit/preset/` (vd. `team-fe`):
   - `constitution-template`: nguyên tắc chất lượng/test, stack Next.js App Router, GraphQL/Apollo, TanStack Query, Turborepo + DI, Tailwind/Shadcn, quy tắc bảo mật.
   - `spec-template`, `plan-template` (mục kiến trúc FE, data fetching, state, a11y, i18n đa tenant), `tasks-template`.
   - Override command khi cần (vd. bước plan phải đọc rules liên quan).
   - Bật kèm `constitution-sync` để constitution tự cập nhật khi preset đổi mà chưa bị sửa tay.
3. **Extension:** đóng gói `security-review` hiện có thành extension local. Tuỳ chọn bật thêm `bug`, `assess`.
4. **Integration theo target:** core lấy `capabilities.speckit.integrationKey` của các target đang bật trong workspace. Thêm/xoá target thì integration Spec Kit đổi theo, vì Spec Kit cũng không hard-code agent.
5. **Lệnh `acc speckit sync <ws>`** (idempotent):
   - Chưa có `.specify` thì chạy `specify init` vào repo hiện có với integration chính (theo hướng dẫn "Existing projects": https://github.github.io/spec-kit/how-to/existing-projects.html; flag chính xác xác nhận khi code).
   - Với mỗi target còn lại: `specify integration install <key>`. Integration mặc định đặt bằng `specify integration use <key>`.
   - `specify preset add --dev speckit/preset --priority 10`; extension: `specify extension add --dev …`.
   - Ghi vào lock: version `specify`, version preset, danh sách integration.
6. **Không render đè:** ACC đưa các path do Spec Kit sinh (skills/commands của speckit) vào danh sách "foreign-managed". Adapter của ACC không tạo skill trùng tên `speckit-*`, và `acc status` không báo drift cho các path này. Muốn tuỳ biến thì sửa preset rồi chạy lại.
7. **Delivery:** mode `local` thì exclude `.specify/` (phần scaffold) và skill/command Spec Kit sinh ra. **`specs/<feature>/`** là tài liệu tính năng, có thể là thứ team muốn commit (xem câu hỏi mở). Mode `commit` làm theo khuyến nghị của Spec Kit: commit baseline `--integration none`, mỗi người `switch` ở máy mình.
8. **Luồng e2e trong agent:**
   - Trong agent: `constitution` (1 lần) → `specify` → `clarify` → `plan` → `tasks` → `implement` → `converge` → `security-review`.
   - Workflow `review/finalize` của ACC chạy sau `converge`.
   - Dashboard Phase 1 đọc `specs/*` (và `feature.json` mà báo cáo nhắc tới) để hiện tiến độ từng feature. Phase 2 ghép phiên agent với spec.

---

## 9. MCP: ACC MCP server là nguồn sự thật + đồng bộ cấu hình MCP

### 9.1 ACC MCP server (`@acc/mcp`): nguồn sự thật cho nội dung (Phase 0b)
**Mục tiêu (theo yêu cầu của anh):** giảm rules/skills nằm trong repo và hạn chế member tự sửa. Mọi agent (Cursor, Kiro, Claude Code, Codex…) lấy nội dung qua MCP.

- **Tools (chỉ đọc):** `get_rules({ path?, tags?, target? })` trả rules đã ghép tầng và lọc theo file đang làm; `get_skill({ id })`; `search({ query, kind? })` (dùng chỉ mục FTS5 trong SQLite); `get_workflow`, `get_constitution`; `sync_status` (repo/máy đang ở bản nào, có drift không).
- **MCP prompts thành slash command:** mỗi skill/workflow/prompt trong `registry/prompts`, `registry/skills` được expose thành MCP prompt. Claude Code liệt kê prompt dạng `/server:prompt` (https://code.claude.com/docs/en/mcp, mục "Use MCP prompts as commands"); Cursor ghi là hỗ trợ MCP Prompts (https://cursor.com/docs/context/mcp). *Kiro và Codex: cần kiểm chứng hỗ trợ prompts khi code.*
- **Resources:** expose `acc://rules/<id>`, `acc://skills/<id>` để IDE nào hỗ trợ thì @-mention được.
- **Transport:** **stdio** khi dùng cá nhân (`acc mcp serve`, đọc thẳng `registry/` + `acc.db`); **Streamable HTTP** khi lên Team Center (chạy trong `@acc/web` route `/api/mcp` hoặc process riêng, có SSO/token).
- **Version:** mỗi phản hồi kèm `rulesVersion` + `contentHash`; server chỉ phục vụ nội dung đã release (git tag), không đọc thay đổi chưa commit, trừ khi bật `--dev`.

### 9.2 Mô hình hybrid: cái gì vẫn phải là file trong repo
**Giới hạn quan trọng:** rules lấy qua MCP **không được tự nạp** như `.cursor/rules` (alwaysApply/globs) hay Kiro steering (`always`/`fileMatch`). Agent phải **chủ động gọi tool**, nên có lúc bỏ qua. **Hooks** cũng **không đi qua MCP được**, vì IDE chạy hook từ file cấu hình. Do đó mỗi workspace có `contentMode`:

| `contentMode` | Ghi vào repo | Lấy qua MCP |
|---|---|---|
| `files` | Như v0.4: toàn bộ rules/skills render ra file | — |
| **`hybrid`** (mặc định v0.5) | (1) **bootstrap rule mỏng** (always-on); (2) **rule `critical: true`**, tức rule always-on bắt buộc (bảo mật, quy ước cốt lõi; giữ ít, vd. ≤ 5); (3) **cấu hình MCP** trỏ tới ACC; (4) **hooks** (sessionStart re-sync, policy); (5) skill do Spec Kit sinh (vẫn là file vì `specify` quản lý) | Mọi rule còn lại (glob/auto/manual), skills, workflows, prompts, constitution |
| `mcp-only` | Chỉ cấu hình MCP + bootstrap | Tất cả (không khuyến nghị) |

**Bootstrap rule** (render theo từng adapter: `.mdc alwaysApply: true`, Kiro `inclusion: always`, `.claude/rules/acc/00-bootstrap.md`, đoạn đầu `AGENTS.override.md`):
```md
# ACC bootstrap (managed by agent-control-center · rules@{{version}})
- Trước khi lập kế hoạch hoặc sửa code: gọi tool `acc.get_rules` với path các file sẽ đụng tới, và tuân theo kết quả.
- Khi task khớp một workflow (plan/implement/review/finalize, speckit…): gọi `acc.get_skill` hoặc dùng slash command của ACC.
- Nếu ACC MCP không phản hồi: báo cho user, tiếp tục với các rule critical đã có trong repo.
```
Chi phí: mỗi lần gọi tool tốn một ít token, và danh sách tool của ACC chiếm context; vì vậy ACC chỉ có khoảng 6–8 tool, mô tả ngắn.

### 9.3 Chống sửa tay
Máy là của member nên **không chặn tuyệt đối được**. Mục tiêu là làm cho việc sửa **vô ích và bị phát hiện**:
1. **Nội dung nằm ở server**, có version và chỉ đọc: sửa file local không đổi được những gì agent nhận qua MCP.
2. **`acc sync` kiểm tra hash** mọi file managed (bootstrap, critical, MCP config, hooks) so với DB và báo `drift`. Dashboard có màn **Drift** theo repo/máy.
3. **Hook `sessionStart` tự re-sync** (Cursor `sessionStart`, Kiro Session Start, Claude `SessionStart`, Codex `SessionStart`): chạy `node <hooks-runtime>/resync.mjs` để kiểm hash nhanh rồi khôi phục file lệch. Giới hạn ~2s, luôn exit 0. Kiro thì không in gì ra stdout, Cursor in `{}`. Codex cần trust hook một lần.
4. **Rule `locked: true`** (thường đi cùng `critical`) không override được bằng tầng dưới hay `overrides`; `acc lint` báo lỗi nếu cố.
5. Team Center: drift báo về center, lead xem tổng hợp (§18).

### 9.4 Đồng bộ cấu hình MCP server cho từng adapter (Phase 0b, ~1 ngày)
Gom `registry/mcp/servers.yaml` (Chrome DevTools, Playwright, codegraph, Figma **và chính ACC**) rồi render ra `.cursor/mcp.json`, `.kiro/settings/mcp.json`, `.mcp.json` (Claude), `[mcp_servers.*]` trong `.codex/config.toml`, hoặc bản `~/` khi `scope: user`. Merge theo key, giữ server anh tự thêm. Secret chỉ để dạng tham chiếu env. Bật/tắt theo profile để tiết kiệm context.

## 10. Config

### 10.1 `acc.config.yaml` (repo `agent-control-center`)
```yaml
schemaVersion: 1
rulesVersion: 1.3.0
owner: me
source: { type: local, path: . }

defaults: { delivery: local, scope: workspace, contentMode: hybrid }   # contentMode: files | hybrid | mcp-only

targets:
  - { id: cursor,      use: builtin:cursor,      enabled: true }
  - { id: kiro,        use: builtin:kiro,        enabled: true }
  - { id: agents-md,   use: builtin:agents-md,   enabled: true, options: { mode: overview } }
  - { id: claude-code, use: builtin:claude-code, enabled: false }
  - { id: codex,       use: builtin:codex,       enabled: false }

speckit:
  version: "1.x"          # pin cụ thể khi cài
  preset: { path: speckit/preset, priority: 10, constitutionSync: true }
  extensions: [ { path: speckit/extensions/security-review } ]

profiles:
  fe-nextjs:
    include: { tags: [base, react, nextjs, ts, graphql, tanstack, tailwind, shadcn, security] }
    skills: [workflow-plan, workflow-implement, workflow-review, workflow-finalize]
    mcp: [chrome-devtools, playwright, figma, codegraph]
    speckit: true

workspaces:
  - { id: shop-web,        profile: fe-nextjs }
  - { id: shop-web-global, profile: fe-nextjs }
  - { id: infra-tools,       profile: fe-nextjs, delivery: local }
  - { id: admin-portal,    profile: fe-nextjs }
  - { id: catalog-module-v2, profile: fe-nextjs }
```

### 10.2 `~/.acc/machine.yaml` (riêng từng máy)
```yaml
machineId: my-mac
memberId: me
platform: darwin
accPath: ~/code/agent-control-center
workspaces:
  shop-web: ~/code/shop-web
telemetry: { enabled: false }
```

### 10.3 Lock → DB
Không còn file lock. Mỗi lần sync ghi vào `~/.acc/acc.db` các bảng `sync_runs`, `generated_files`, `speckit_installs` (§13). Hash tính **sau khi chuẩn hoá CRLF thành LF**. `acc db export <ws>` xuất JSON khi cần debug. Mode `commit` thêm `.acc/marker.json` (`rulesVersion`, `contentHash`, `syncedAt`) để người khác trong repo biết đang ở bản nào.

---

## 11. Commands

| Lệnh | Mô tả |
|---|---|
| `acc init` | Tạo `~/.acc/machine.yaml` và `~/.acc/acc.db` (chạy migration); scaffold repo nếu thư mục trống |
| `acc db migrate/backup/export` | Migration Drizzle, sao lưu file DB, xuất JSON |
| `acc rule new/list`, `acc skill new/list`, `acc agent new/list` | Tạo/liệt kê artifact |
| `acc lint` | Frontmatter, id trùng, `auto` thiếu description, rule > 500 dòng, AGENTS.override.md gần 32 KiB, secret viết thẳng, quyền nguy hiểm trong config tool (`rm *`, tắt TLS) |
| `acc target list/add/remove/enable/disable` | Quản lý adapter (`--scaffold`, `--clean`) |
| Dashboard › Workspaces › Add workspace | Thêm repo: chọn thư mục, đăng ký và sync ngay. Không có lệnh `acc workspace`; `acc sync <repo>` cũng đăng ký repo |
| `acc sync [ws…\|--all] [--target] [--dry-run] [--force] [--adopt] [--quiet]` | Render theo `contentMode` (files/hybrid), cập nhật exclude, ghi DB, dọn file mồ côi; `--quiet` dùng cho hook sessionStart |
| `acc mcp list/sync` | (0b) Đồng bộ MCP config |
| `acc mcp serve [--stdio\|--http] [--dev]` | (0b) Chạy ACC MCP server |
| `acc ui` | (Phase 1) Chạy `@acc/web` ở `127.0.0.1` |
| `acc speckit sync/status [ws]` | (0b) Cài/cập nhật Spec Kit theo §8 |
| `acc diff`, `acc status`, `acc doctor` | Drift, file tracked bị bỏ qua, nguồn cấp máy, công cụ đã cài (Cursor, Kiro, claude, codex, python, uv, specify) |
| `acc release <patch\|minor\|major>` | Bump version, CHANGELOG, tag `rules@x.y.z` |
| `acc hooks install/uninstall` | Phase 2 |

---

## 12. macOS + Windows

- **Ngôn ngữ:** CLI và mọi script hook/telemetry viết bằng Node/TS, không dùng bash/PowerShell riêng. Hook được render dạng `node "<đường dẫn tuyệt đối>/acc-telemetry.mjs" <target> <event>`. Path tuyệt đối không phải vấn đề vì ở mode `local` file sinh ra là file riêng của từng máy. Cursor trên Windows chạy lệnh hook qua PowerShell, nên lệnh phải là một lệnh `node` đơn giản, quote đúng.
- **Path:** trong config/lock luôn dùng POSIX (`/`); dùng `path.posix` cho path tương đối trong repo và `path.resolve` khi ghi. `~` mở bằng `os.homedir()` (Windows: `%USERPROFILE%`). Tôn trọng `CODEX_HOME`. Path cấp máy theo OS lấy từ adapter (vd. Codex: `%USERPROFILE%\.codex`).
- **Copy, không symlink:** Windows cần Developer Mode/admin mới tạo được symlink; Claude coi symlink trỏ ra ngoài dự án là external import và bỏ qua rule có `paths`. Có thể bật `--link` trên macOS nhưng **không phải mặc định**.
- **Line ending:** luôn ghi `\n`; hash tính sau khi chuẩn hoá CRLF thành LF để `core.autocrlf` không gây báo drift giả. Repo `agent-control-center` có `.gitattributes`: `* text=auto eol=lf`.
- **Hệ thống file không phân biệt hoa thường** (mặc định trên cả macOS và Windows): id bắt buộc viết thường kebab-case; `acc lint` phát hiện id trùng khi so không phân biệt hoa thường.
- **Ghi file an toàn:** ghi file tạm rồi rename (atomic), tránh IDE đọc phải file đang ghi dở.
- **SQLite:** ưu tiên `node:sqlite` (có sẵn trong Node, **không cần build native**, nên không vướng node-gyp/Visual Studio Build Tools trên Windows). Yêu cầu Node có `node:sqlite` dùng được không cần flag (Node ≥ 22.13 / 24 LTS, xác nhận khi init). Fallback `better-sqlite3` (có prebuilt binary). Drizzle hỗ trợ cả hai driver (https://orm.drizzle.team/docs/get-started-sqlite). Bật WAL để CLI, MCP server và web đọc/ghi đồng thời.
- **Spec Kit:** cần Python 3.11+ và `uv` trên cả hai OS; `acc doctor` hướng dẫn cài.
- **CI:** GitHub Actions chạy ma trận `macos-latest` + `windows-latest` cho test snapshot và e2e sync vào một repo mẫu.

---

## 13. Data model và DB local (SQLite + Drizzle)

### 13.1 Phân vai
- **Git (Markdown):** *nội dung* rules/skills/prompts/agents/preset. Review qua PR, có diff, lịch sử, rollback. Cursor/Kiro/Claude/Codex cũng chỉ đọc file.
- **SQLite `~/.acc/acc.db`:** *trạng thái và metadata*: repo, máy, target, lịch sử sync, hash/lock, chỉ mục tìm kiếm, telemetry Phase 2. Dashboard và MCP server query trực tiếp.
- **Team Center:** cùng schema Drizzle với dialect **Postgres** trên server nội bộ. Thay FTS5 bằng `tsvector`/pg_trgm (embedding là tuỳ chọn).
- Drizzle là lựa chọn chính (nhẹ, schema TS, migration bằng `drizzle-kit`). **Prisma** là phương án thay thế nếu cần Studio/ecosystem, nhưng nặng hơn cho CLI local.

### 13.2 Bảng (Phase 0–2)
| Bảng | Cột chính | Ghi chú |
|---|---|---|
| `members` | id (`me`), name, email | Team Center: id SSO |
| `machines` | id, member_id, platform, hostname, acc_version, last_seen_at | |
| `targets` | id, use, adapter_version, enabled, options_json, capabilities_json | Phản chiếu `acc.config.yaml` (git vẫn là nguồn) |
| `profiles` | id, include_json, skills_json, mcp_json, speckit | |
| `workspaces` | id, profile_id, delivery, content_mode, scope_default, unit_id? | |
| `workspace_machines` | workspace_id, machine_id, path | Path theo máy |
| `rule_set_versions` | version, source_commit, released_at, changelog | Từ git tag |
| `artifacts` | id, kind (`rule`/`skill`/`prompt`/`agent`/`mcp`/`hook`), version, scope, layer, locked, critical, tags_json, content_hash, source_path | Chỉ metadata + hash |
| `artifacts_fts` | FTS5(id, title, description, body) | Phục vụ `search` của MCP/web |
| `sync_runs` | id, workspace_id, machine_id, member_id, rules_version, content_mode, targets_json, result, started_at, finished_at | Thay lock |
| `generated_files` | sync_run_id, workspace_id, target_id, path, scope, hash, status (`managed`/`tracked-skipped`/`foreign`/`drift`) | Lock + drift |
| `drift_events` | id, workspace_id, machine_id, path, expected_hash, actual_hash, detected_by (`sync`/`hook`), resolved_at | Màn Drift |
| `speckit_installs` | workspace_id, specify_version, preset_version, integrations_json, updated_at | |
| `mcp_calls` *(0b, tuỳ chọn)* | ts, tool, artifact_ids_json, workspace_id, target_id | Đo rule/skill nào được dùng; **không lưu nội dung** |
| `agent_sessions` *(P2)* | id, target_id, workspace_id, machine_id, member_id, model, started_at, ended_at, status | |
| `agent_events` *(P2)* | id, session_id, type (CanonicalEvent), ts, meta_json | Chỉ metadata |

Mở rộng Team Center (§18.9): `teams`, `team_memberships`, `layers`, `units`, `contracts`, `api_manifests`, `mfe_manifests`, `lessons`.

## 14. Phase 1 / 2 dùng Phase 0 thế nào
- **Phase 1 (dashboard `@acc/web` ở `apps/web`):** Next.js App Router, Shadcn UI + **Animate UI** (`pnpm add @animate-ui/react motion`, rồi `pnpm dlx @animate-ui/cli@latest animate all` để chuyển component Shadcn sang primitive có animation; bọc `AnimateUIProvider` để chỉnh tempo; https://animate-ui.com/docs/installation), TanStack Query. **Route handlers** (`runtime = 'nodejs'`) đọc SQLite qua `@acc/db`, dùng lại `@acc/core`; chạy bằng `acc ui` ở `127.0.0.1`. Màn hình: catalog artifact (preview output từng target bằng `adapter.render()`); ma trận Target × Workspace (bật/tắt = ghi config); drift và version từ lock + sync-log; tab Spec Kit (preset version, integration, tiến độ `specs/*`).
- **Drift view:** từ `drift_events` + `generated_files`.
- **MCP usage:** từ `mcp_calls` (rule/skill nào hay được gọi).
- **Team Center:** `@acc/mcp` thêm Streamable HTTP và auth (§9.1, §18.3).
- **Phase 2 (telemetry):** hooks capability của từng adapter map CanonicalEvent sang event gốc:

| Canonical | Cursor | Kiro | Claude Code | Codex |
|---|---|---|---|---|
| session.start | `sessionStart` | Session Start | `SessionStart` | `SessionStart` |
| session.end | `sessionEnd` | Session End (CLI V3) | `SessionEnd` | `SessionEnd` |
| tool.post | `postToolUse` | `PostToolUse` | `PostToolUse` | `PostToolUse` |
| file.edited | `afterFileEdit` | `PostFileSave` | (qua `PostToolUse` Edit/Write) | (qua `PostToolUse`) |
| agent.stop | `stop` | `Stop` | `Stop` | `Stop` (phải trả JSON) |
| subagent.stop | `subagentStop` | `SubagentStop` | `SubagentStop` | `SubagentStop` |

  Quy tắc: chỉ dùng hook command; không gắn vào permission hook; script luôn exit 0 và in đúng thứ tool cần (Cursor `{}`, Kiro không in gì, Codex `Stop` trả `{}`); chỉ thu metadata, không thu prompt/code. Codex cần anh trust hook một lần trong `/hooks`. Các hook policy hiện có (allowlist `preToolUse`, auth-code-review) cũng chuyển về `hooks/` và render qua cùng cơ chế.

## 15. Kế hoạch

**Bước 0 (trước khi code):** init repo `agent-control-center` (pnpm + Turborepo, khung package `@acc/*` rỗng, CI). Sau đó **nhờ Kiro gửi design** (Kiro spec: requirements/design/tasks, lưu vào `docs/`) để anh review trước, rồi mới code.

**Phase 0a (~11 ngày):**
| Ngày | Việc |
|---|---|
| 1 | `@acc/core`: schema zod (rule/skill/prompt/agent/config), loader `registry/`, `acc lint` |
| 2 | `@acc/db`: schema Drizzle + migration SQLite (`node:sqlite`), `acc init`, `acc db *` |
| 3 | Registry adapter (builtin/path/npm qua jiti), `acc target *`, dedupe skill |
| 4 | Ghi file atomic, `delivery: local` (block exclude), file tracked, ghi `sync_runs`/`generated_files`, `--dry-run`, `acc diff` |
| 5 | `@acc/adapters-cursor` |
| 6 | `@acc/adapters-kiro` + thử thật trong Kiro |
| 7 | `@acc/adapters-agents-md` + `@acc/adapters-codex` |
| 8 | `@acc/adapters-claude-code` |
| 9 | Migrate rules/steering/workflow hiện có của d2c, web-infra; sync `contentMode: files` vào 2 repo |
| 10 | Kiểm thử Windows (CI), `acc status/doctor/release` |
| 11 | Dự phòng |

**Phase 0b (~6 ngày):**
| Ngày | Việc |
|---|---|
| 1–2 | `@acc/mcp` stdio: `get_rules`/`get_skill`/`search` (FTS5)/`sync_status`, MCP prompts, resources |
| 3 | `contentMode: hybrid`: bootstrap rule theo adapter, rule `critical`/`locked`; MCP config sync (§9.4) |
| 4 | `@acc/hooks-runtime`: sessionStart re-sync cho 4 tool, `drift_events` |
| 5–6 | `acc speckit sync/status` + preset `team-fe` + extension security-review |

**Phase 1 (~1–1,5 tuần):** `@acc/web` (Next.js + Shadcn + Animate UI): Catalog, Targets × Workspaces, Drift, Versions, Spec Kit, MCP usage.

**DoD Phase 0 (a+b):**
- `acc sync --all` chạy được ở cả `files` và `hybrid` cho 5 adapter trên d2c và web-infra, `git status` sạch.
- Trong Cursor/Kiro/Claude, agent gọi được `acc.get_rules`, và slash command từ MCP prompt hoạt động ở tool có hỗ trợ.
- Sửa tay bootstrap/critical thì `acc status` báo drift, mở phiên mới thì file được khôi phục.
- Chạy được trên macOS và Windows.

## 16. Ngoài phạm vi
Dashboard (Phase 1), auth, multi-member, telemetry, khởi chạy agent headless, MCP HTTP/auth, Team Rules trên Cursor dashboard, plugin marketplace, toàn bộ phần **Team Center** (§18).

## 17. Quyết định tạm chốt

> **Tạm chốt (chờ anh Thiên xác nhận).** Spec và kế hoạch đang làm theo các mặc định dưới đây. Anh đổi ý thì chỉ cần sửa `acc.config.yaml`, không phải thiết kế lại.

| # | Vấn đề | Tạm chốt (chờ anh Thiên xác nhận) | Áp vào spec |
|---|---|---|---|
| T1 | `specs/<feature>/` của Spec Kit có commit không | **Không commit**, để `local` như phần còn lại (ẩn qua `.git/info/exclude`) | `speckit.specsDelivery: local` |
| T2 | 29 file AI-config đã commit (d2c 5, web-infra 24) | **Giữ nguyên, ACC không đụng**: không ghi đè, không exclude, chỉ báo `tracked-skipped`. Muốn ACC quản lý thì chạy `--adopt` sau | §5 |
| T3 | Adapter Claude Code và Codex | **Build sẵn nhưng tắt mặc định** (`enabled: false`). Bật bằng `acc target enable claude-code` | §10.1 |
| T4 | Constitution Spec Kit | **Một constitution FE chung** trong preset `team-fe`. Repo nào cần khác thì dùng **override riêng của repo** (`.specify/templates/overrides/` hoặc vars của workspace), ví dụ quy tắc multi-tenant cho app-global | §8 |
| T5 | 10 spec Kiro | **Giữ song song với Spec Kit, không migrate.** Repo đang dùng Kiro spec cứ tiếp tục; Spec Kit dùng cho repo đã có `.specify` | §8 |

Config tương ứng:
```yaml
speckit:
  specsDelivery: local              # T1
  preset: { path: speckit/preset, constitution: shared, allowRepoOverride: true }  # T4
  kiroSpecs: keep                   # T5
targets:
  - { id: claude-code, use: builtin:claude-code, enabled: false }   # T3
  - { id: codex,       use: builtin:codex,       enabled: false }   # T3
sync:
  trackedFiles: skip                # T2 (skip | adopt)
```

---

## 18. Roadmap: Team Center (làm sau Phase 1 và Phase 2)

> Phạm vi: **chưa làm trong Phase 0–2.** Phần này định hướng để Phase 0–2 không chặn đường mở rộng. Thứ tự dự kiến: Phase 0a (CLI + DB) → Phase 0b (ACC MCP server local, hybrid, Spec Kit) → Phase 1 (dashboard `@acc/web`) → Phase 2 (telemetry) → **Phase 3: Team Center**.

### 18.1 Mục tiêu và nguyên tắc
- Một **center chung cho team**, chạy trên **hạ tầng nội bộ của công ty** (server/k8s nội bộ, SSO công ty). Không dùng SaaS bên ngoài cho dữ liệu này.
- "Train" ở đây nghĩa là **gom kiến thức dùng chung** (rules, skills, bài học, hợp đồng API), **không phải fine-tune model**. Fine-tune vừa tốn kém, vừa phải đưa code nội bộ ra ngoài, và lợi ích không rõ với team cỡ này.
- **Chỉ đồng bộ thứ đã chọn lọc, qua PR review.** Center là nơi phân phối, không phải nơi gom mọi thứ.

| Đồng bộ lên center | **Không bao giờ** đồng bộ |
|---|---|
| Rules, skills, workflows, agent profiles | Prompt gốc, lịch sử chat, transcript |
| Spec Kit preset/extension, constitution chung | Code, diff, nội dung file |
| Cấu hình MCP (chỉ tham chiếu env, không có secret) | Secret, token, API key, `.env` |
| Telemetry tối thiểu: agent nào chạy, phiên bắt đầu/kết thúc, task xong/fail, rule/skill nào được dùng, phiên bản rules | Nội dung tool call, output của agent |
| API manifest, hợp đồng service, manifest microfrontend (chỉ signature/schema) | Thân hàm, logic nghiệp vụ |
| Bài học đã đúc kết (vd. lỗi review hay gặp), do người duyệt | Log thô chưa qua chọn lọc |

### 18.2 Kiến trúc tổng quát
```
 Repo của team (Git nội bộ)          Team Center (server nội bộ)            Máy dev
 ─────────────────────────           ───────────────────────────           ─────────
 agent-control-center (rules) ──PR──▶ Registry: artifact + version ──────▶ acc sync (pull)
 CI mỗi repo/service ── publish ───▶ Registry: manifest + contract        ▲
                                     Telemetry store (metadata)  ◀── acc-telemetry (opt-in)
                                     ACC MCP server (read-only)  ◀── agent (Cursor/Kiro/Claude/Codex)
                                     Dashboard team (Phase 1 mở rộng) + SSO
```
- Nguồn sự thật của rules vẫn là **git** (`registry/` ở root repo `agent-control-center`, cùng các repo rules của từng team). Center **index** git và phục vụ đọc. Ghi đi qua PR, không qua API. `registry/` không phải package; `@acc/registry` (nếu thêm sau) chỉ để version/publish.
- `acc sync` thêm `source: { type: center, url }`: kéo artifact đã ghép theo tầng về máy, rồi render qua adapter như Phase 0. Delivery `local` vẫn là mặc định.
- Telemetry Phase 2 thêm `acc-telemetry --report <center>` (opt-in theo máy) và chỉ gửi đúng các field metadata ở trên.

### 18.3 ACC MCP server (read-only) cho mọi agent
Nâng `@acc/mcp` (Phase 0b, stdio local) thành bản chạy trên center (HTTP, xác thực SSO/token nội bộ), phân phối cấu hình qua cơ chế MCP sync (§9.4). Tools dự kiến:

| Tool | Trả về |
|---|---|
| `list_rules` / `get_rule` | Rules đã ghép theo tầng cho repo/đường dẫn đang hỏi |
| `list_skills` / `get_workflow` | Skills, workflows, preset Spec Kit |
| `search_lessons` | Bài học đã duyệt (vd. "lỗi review hay gặp ở phần auth", "anti-pattern TanStack Query") |
| `search_api` | Tra method/hook/service trong API manifest của mọi repo (§18.4) |
| `get_contract` / `search_contracts` | Hợp đồng service: endpoint, query/mutation, rpc (§18.5) |
| `get_mfe_manifest` | Module expose, props, event, route của microfrontend (§18.6) |
| `sync_status` | Repo/máy đang dùng bản rules nào, có drift không |

Nguyên tắc: **chỉ đọc**; mỗi tool trả kết quả ngắn kèm link nguồn; **không thay thế file sync**, vì rules vẫn phải nằm trong file để tool tự nạp.

### 18.4 Kiến thức code giữa các repo
Ví dụ cần giải quyết: người khác trong team làm repo khác, anh muốn hỏi AI "repo đó có method nào hỗ trợ việc X".

**Bước 1 (mặc định): API manifest cho từng repo**
- Sinh trong CI (hoặc khi chạy `acc sync`) bằng TypeScript compiler API / `ts-morph`, đọc **public exports** của từng package trong Turborepo: function, hook, component, service, class method, type.
- Mỗi mục chỉ có: tên, **signature**, **JSDoc**, path, package, version. **Không có thân hàm.**
- Định dạng `acc-api-manifest.json` (schema có version), publish lên center sau mỗi lần merge vào nhánh chính.
- Center gom manifest của mọi repo và đánh index full-text (thêm embedding nếu cần, chạy nội bộ). Agent tra qua `search_api`.
- Ưu điểm: rẻ, không lộ code, hợp với monorepo vì chỉ cần đọc export của các package.

**Bước 2 (tuỳ chọn, khi cần sâu hơn): index code tập trung**
- Center clone (read-only) các repo của team rồi chạy **codegraph** (anh đang dùng MCP này) hoặc index ngữ nghĩa, để trả về đoạn code liên quan.
- **Bắt buộc chạy trên server nội bộ**, phân quyền theo quyền đọc repo trên Git nội bộ. Chỉ bật cho repo được owner đồng ý.

**Tạm thời (không cần center):** dùng multi-root workspace trong IDE, hoặc cho agent đọc repo kia qua Git MCP.

### 18.5 Microservices (BE): contract registry
- CI của mỗi service publish **hợp đồng** lên center, kèm `version`, `owningTeam`, `service`, `env`:
  - **OpenAPI** (REST),
  - **GraphQL schema**; nếu dùng **Apollo Federation** thì publish **subgraph** và lấy **supergraph** đã compose,
  - **gRPC `.proto`**.
- Center lưu theo version, phát hiện breaking change giữa hai version (cảnh báo trong dashboard), cho tra qua `get_contract` / `search_contracts`.
- Lợi ích: agent bên FE hỏi "service order có endpoint nào lấy lịch sử đơn" sẽ nhận câu trả lời từ **schema thật**, không bịa endpoint.

### 18.6 Microfrontends (FE): MFE manifest
Mỗi app con xuất `acc-mfe-manifest.json` trong CI:
- **Module Federation exposes** (tên module, path, kiểu/props của component được expose),
- **props** và **event giao tiếp giữa các app** (tên event, payload type, ai phát, ai nghe),
- **route** mà app sở hữu,
- **shared deps** cùng version (React, Next.js, design system, Apollo…), dùng để cảnh báo lệch version giữa các app,
- `owningTeam`, `version`.

Agent dùng manifest này để biết nên tái dùng component nào và sửa app A thì ảnh hưởng tới app B ra sao.

### 18.7 Rules nhiều tầng
```
company   (rules chung công ty: bảo mật, commit, review)
  └─ domain   (fe | be | mobile …)
       └─ unit    (service / app / repo cụ thể)
```
- Mỗi artifact có thêm `layer: company|domain|unit` và `layerKey` (vd. `domain: fe`, `unit: shop-web`).
- Lúc sync, ACC ghép theo thứ tự company → domain → unit. Cùng `id` thì **tầng dưới override tầng trên** (thay cả rule, hoặc `merge: append` để nối thêm nội dung). Tầng trên có thể đánh dấu `locked: true` cho rule bắt buộc (vd. bảo mật); tầng dưới không override được, `acc lint` báo lỗi nếu cố override.
- Phase 0 coi mọi rule hiện có là `layer: unit`/`domain: fe`, nên không phải đổi gì khi lên Team Center.

### 18.8 Phân quyền
- **Đọc tất cả:** mọi thành viên (và agent qua MCP) đọc được rules, manifest, contract của mọi team.
- **Mỗi team chỉ ghi phần của mình:** rules tầng `domain`/`unit` và manifest/contract của service/app do team sở hữu. Tầng `company` do nhóm owner nhỏ (vd. tech lead) duyệt.
- Thực thi bằng **CODEOWNERS + branch protection** trên repo rules (ghi qua PR), và **token CI theo service** khi publish manifest/contract. Dashboard chỉ hiển thị, không là đường ghi thứ hai.
- Telemetry: thành viên xem được dữ liệu của chính mình; lead xem số liệu tổng hợp theo team. Không có nội dung prompt/code để xem.

### 18.9 Data model bổ sung
Mở rộng từ §13. Các entity cũ giữ nguyên.

| Entity mới | Field chính |
|---|---|
| `Team` | id, name, domain (`fe`/`be`/…), parentTeamId? |
| `TeamMembership` | teamId, memberId, role (`reader`/`writer`/`owner`) |
| `Layer` | id, kind (`company`/`domain`/`unit`), key, ownerTeamId |
| `Unit` (service/app/repo) | id, kind (`service`/`mfe`/`repo`), ownerTeamId, repoUrl |
| `Contract` | id, unitId, type (`openapi`/`graphql-subgraph`/`graphql-supergraph`/`grpc`), version, schemaHash, blobRef, publishedAt, breakingFrom? |
| `ApiManifest` | id, unitId, packageName, version, entries[] (name, kind, signature, jsdoc, path), commit |
| `MfeManifest` | id, unitId, version, exposes[], events[], routes[], sharedDeps{} |
| `Lesson` | id, title, body, tags, sourceRef (PR/review), approvedBy, layerId |
| `TelemetryEvent` | (mở rộng `AgentEvent`) chỉ metadata: memberId, machineId, targetId, unitId, type, artifactIds[], rulesVersion, ts |

Cách các field hiện có mở rộng:
- `memberId`: từ `"me"` thành id thật trong SSO. `acc init` trên máy mới sẽ đăng nhập center và ghi `memberId` thật vào `~/.acc/machine.yaml`. Lock/sync-log cũ có `me` được map sang member của anh khi import.
- `machineId`: giữ nguyên, thêm quan hệ `Machine.memberId` → `Member` thật. Center dùng để biết máy nào đang ở bản rules nào (drift theo máy).
- `Workspace`: thêm `unitId` để nối với `Unit` (service/app), từ đó lấy layer `unit` cùng manifest/contract.
- `Artifact`: thêm `layer`, `layerKey`, `locked`, `ownerTeamId`.
- `SyncRun`/`GeneratedFile`: giữ nguyên, thêm `sourceCenterVersion` khi kéo từ center.

### 18.10 Triển khai từng bước (ước lượng sơ bộ)
| Bước | Nội dung | Phụ thuộc |
|---|---|---|
| 3.1 | Rules nhiều tầng + CODEOWNERS trên repo rules; `source: center` chỉ đọc qua git | Phase 0 |
| 3.2 | Center tối thiểu (`@acc/web` + Postgres nội bộ (cùng schema Drizzle), SSO): index artifact, sync-log và drift theo máy | Phase 1 |
| 3.3 | ACC MCP server bản center (HTTP + SSO; rules/skills/lessons/sync_status) | Phase 0b |
| 3.4 | API manifest generator (`ts-morph`) + publish từ CI + `search_api` | 3.2 |
| 3.5 | Contract registry (OpenAPI/GraphQL/proto) + MFE manifest + cảnh báo breaking change/lệch shared deps | 3.2 |
| 3.6 | Telemetry team (opt-in) + dashboard tổng hợp | Phase 2 |
| 3.7 | (Tuỳ chọn) Index code tập trung trên server nội bộ | 3.4, đồng ý của owner repo |

Điều kiện trước khi bắt đầu Phase 3: Phase 0–2 đã được anh dùng ổn định; có chỗ đặt server nội bộ và SSO; bộ phận bảo mật đồng ý danh sách dữ liệu ở §18.1.

## Tham khảo
- Animate UI https://animate-ui.com/docs/installation · Drizzle SQLite https://orm.drizzle.team/docs/get-started-sqlite · Claude Code MCP prompts https://code.claude.com/docs/en/mcp · Cursor MCP https://cursor.com/docs/context/mcp
- Apollo Federation (supergraph) https://www.apollographql.com/docs/federation/ · OpenAPI https://spec.openapis.org/oas/latest.html · Module Federation https://module-federation.io/
- Cursor: Rules https://cursor.com/docs/context/rules · Skills https://cursor.com/docs/context/skills · Hooks https://cursor.com/docs/agent/hooks · MCP https://cursor.com/docs/context/mcp
- Kiro: Steering https://kiro.dev/docs/steering/ · Hooks https://kiro.dev/docs/hooks/ · https://kiro.dev/docs/hooks/types/ · https://kiro.dev/docs/hooks/actions/ · MCP https://kiro.dev/docs/mcp/configuration/
- Claude Code: Memory https://code.claude.com/docs/en/memory · Skills https://code.claude.com/docs/en/skills · Subagents https://code.claude.com/docs/en/sub-agents · Hooks https://code.claude.com/docs/en/hooks · MCP https://code.claude.com/docs/en/mcp
- Codex: AGENTS.md https://developers.openai.com/codex/guides/agents-md · Skills https://developers.openai.com/codex/skills · Custom prompts (deprecated) https://developers.openai.com/codex/custom-prompts · Hooks https://developers.openai.com/codex/hooks · MCP https://developers.openai.com/codex/mcp
- AGENTS.md https://agents.md/
- Spec Kit https://github.com/github/spec-kit · Integrations https://github.github.io/spec-kit/integrations/index.html · Presets https://github.github.io/spec-kit/presets/overview.html
- Git exclude https://git-scm.com/docs/gitignore
