---
title: Cài đặt và thiết lập
order: 1
icon: download
summary: Cài ACC, chạy acc init và acc sync, chọn cách giao file (local hoặc commit) và mở dashboard.
---

# Cài đặt và thiết lập

ACC là CLI, MCP server và dashboard chạy trên máy của bạn. Trang này đi từ yêu cầu phần mềm đến lần sync đầu tiên và việc mở dashboard. Máy đã có lịch sử chat của agent thì làm tiếp theo [Lần đầu setup](./first-setup.md): đăng ký repo, nhập phiên cũ, nhập memory và cài hook.

## Yêu cầu phần mềm
Cần Node.js 22.16 trở lên và pnpm 10 (khi chạy từ clone). `node:sqlite` có từ 22.13, nhưng chỉ bản 22.16 trở lên mới có FTS5 mà chỉ mục memory cần. `bin/acc.js` kiểm tra Node trước khi nạp bundle và in hướng dẫn nâng cấp nếu quá cũ.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc doctor` in dòng `ok node <version>` hoặc `fail node <version> needs >=22.16`
- **Cài đặt:** `.nvmrc` trong repo; `packageManager` là `pnpm@10.33.4`
- **Giới hạn:** Node 22.13 đến 22.15 chạy được `node:sqlite` nhưng thiếu FTS5, nên lệnh memory báo lỗi và yêu cầu nâng Node

## Quickstart từ clone
Dùng khi bạn có mã nguồn ACC. Các lệnh chạy qua `pnpm exec` nên không cần `acc` trong PATH.

```sh
pnpm install
pnpm build
pnpm exec acc init
pnpm exec acc sync .
pnpm exec acc mcp serve
pnpm --filter @acc/dashboard dev
```

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc init`, `acc sync .`, `acc mcp serve`; kiểm tra thêm bằng `acc doctor` và `acc lint`
- **Cài đặt:** `--registry <dir>`, biến `ACC_REGISTRY` hoặc `ACC_ROOT` để trỏ lệnh tới thư mục registry khác (`--registry` thắng `ACC_ROOT`)
- **Giới hạn:** `pnpm exec acc` không đưa `acc` vào PATH. Entry MCP do `acc init` và `acc sync` ghi dùng đường dẫn tuyệt đối tới node và `bin/acc.js`, nên không cần PATH

## acc init
Chạy một lần cho mỗi máy. Lệnh ghi `~/.acc/machine.yaml`, tạo `~/.acc/acc.db` và (trừ khi có `--no-user`) chạy cài đặt cấp người dùng. Chạy lại không đổi gì nếu không có thay đổi.

Lệnh chỉ cài đặt các công cụ AI có trên máy: Cursor, Kiro, Claude Code, Codex và Hermes. Một công cụ được coi là đã cài khi file chạy của nó nằm trong `PATH` (`cursor`, `kiro`, `claude`, `codex`, `hermes`, thêm `cursor-agent` và `kiro-cli`) hoặc ứng dụng nằm ở chỗ quen thuộc (`/Applications` hoặc `~/Applications` trên macOS, `%LOCALAPPDATA%\Programs` trên Windows, `/opt` và `/usr/share` trên Linux). Thư mục cấu hình như `~/.cursor` không được tính, vì chính ACC tạo ra nó. Lệnh in một dòng cho mỗi công cụ (`use kiro (found ...)`, `skip cursor (not installed)`) và lưu danh sách đã chọn thành `targets` trong `machine.yaml`. Các lần sync, `acc hooks install` và cài đặt cấp người dùng sau đó bỏ qua các công cụ còn lại và không tạo file hay thư mục cho chúng. `--target cursor,kiro` tự chỉ định công cụ và thắng việc dò tìm, nên bạn có thể cài đặt trước khi cài công cụ. Cài công cụ sau này thì chạy lại `acc init`, hoặc chạy `acc target enable <id>`.

- **Mở ở đâu:** Không có. Thông tin máy hiển thị ở [Machines](/settings/machines) và [Paths & database](/settings/system)
- **CLI / MCP:** `acc init [--no-user] [--target <ids>]`
- **Cài đặt:** `ACC_HOME` đổi thư mục dữ liệu (mặc định `~/.acc`). `accPath` trong `machine.yaml` ghi registry đang dùng; chạy từ gói đã cài mà không có clone thì `accPath` là thư mục `pack/` của gói
- **Giới hạn:** Chạy lại sau khi đổi hoặc cài lại ACC, hoặc sau khi nâng Node dưới nvm, để entry MCP cấp người dùng trỏ đúng

## acc sync cho một repo
Ghi rule, skill, cấu hình MCP và hook vào repo theo định dạng của từng adapter bật trong `acc.config.yaml`. Lần đầu lệnh đăng ký repo vào `acc.db` (id là tên thư mục) và ghi hash của từng file. File đã được git theo dõi bị bỏ qua (`tracked-skipped`).

- **Mở ở đâu:** [Workspaces](/workspaces), nút **Add workspace** và nút **Sync**
- **CLI / MCP:** `acc sync [repo] [--dry-run] [--quiet] [--if-registered] [--tools codegraph,archify] [--skip-tools]`, `acc status [repo]`
- **Cài đặt:** `targets` và `defaults.contentMode` (`files`, `hybrid`, `mcp-only`; mặc định `hybrid`) trong `acc.config.yaml`. `acc target list|enable <id>|disable <id>` bật tắt adapter. Mặc định bật cursor và kiro; agents-md, claude-code và codex tắt
- **Giới hạn:** Repo có `disabled` bị từ chối cho tới khi chạy `acc workspace enable <id>`. `--if-registered` bỏ qua thư mục chưa đăng ký (hook dùng cờ này). `--dry-run` chỉ in kế hoạch

## Cài đặt cấp người dùng (`acc sync --user`)
Đặt một entry MCP vào file MCP trong thư mục home của từng adapter bật (Cursor, Kiro, Claude Code, Codex), cộng hook telemetry và rule `session-handoff` cho Cursor và Kiro. Một lần cho mọi repo. Entry không có `--workspace`, server tự tìm repo theo từng request. Chỉ key `agent-control-center` bị ghi, các server khác giữ nguyên.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc sync --user [--dry-run]`; `acc init` cũng chạy lệnh này
- **Cài đặt:** Các file ghi tới: `~/.cursor/mcp.json`, `~/.kiro/settings/mcp.json`, `~/.claude.json`, `~/.codex/config.toml`
- **Giới hạn:** Khi cả file repo và file người dùng đều có `agent-control-center`, entry của repo thắng và được dùng nguyên (không trộn trường). Hook re-sync chỉ cài theo repo, không cài cấp người dùng. Mỗi file được sao lưu một lần trước khi ghi lần đầu

## Cách giao file: delivery local hoặc commit
`delivery` quyết định file ACC ghi có vào git hay không. `local` (mặc định) ghi file và thêm vào `.git/info/exclude`, nên không bao giờ vào git. `commit` dành cho file bạn định commit, nên dùng lệnh `acc` trần, không có đường dẫn của máy này.

- **Mở ở đâu:** Hộp thoại **Add workspace** ở [Workspaces](/workspaces), mục **Delivery**
- **CLI / MCP:** `acc sync <repo>` dùng giá trị đã lưu của repo
- **Cài đặt:** `defaults.delivery` trong `acc.config.yaml`. Thứ tự ưu tiên: tuỳ chọn truyền vào, giá trị đã lưu cho repo trong `acc.db`, rồi `defaults.delivery`
- **Giới hạn:** Với `commit` hoặc file MCP đã nằm trong git mà ghi `acc`, agent cần `acc` trong PATH của nó (`npm i -g @ptthien/acc`, hoặc `npm link` trong `packages/acc` khi chạy từ clone). Với `commit` không có symlink

## Thư mục `.acc/` và symlink
Với `delivery: local`, ACC đặt nội dung nó sở hữu vào `.acc/` và trỏ từng công cụ tới đó bằng symlink. `.acc/rules/<id>.md` là một file rule; `.cursor/rules/acc/<id>.mdc`, `.kiro/steering/acc-<id>.md` và `.claude/rules/acc/<id>.md` là link tới nó. `.acc/skills/` được `.kiro/skills`, `.claude/skills` và `.agents/skills` link tới. `.acc/manifest.json` ghi đường dẫn nào là link, đường dẫn nào là bản sao.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc sync <repo>`, `acc status <repo>`
- **Cài đặt:** `defaults.link: copy` trong `acc.config.yaml` ép ghi bản sao thay vì link
- **Giới hạn:** Nơi không tạo được link (Windows không đủ quyền, `EPERM`) ACC ghi bản sao và theo dõi hash. File MCP, hook, `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.local.md` và `.codex/config.toml` luôn là file thật. File ACC ghi trước đó chỉ được thay bằng link khi chưa bị sửa; file bị sửa tay được báo `kept-modified` và giữ nguyên

## Lệnh MCP ghi theo từng máy
Agent chạy MCP server với PATH riêng, thường không có `acc`. Vì vậy ACC ghi lệnh tuyệt đối tính ngay trên máy đang ghi: `<node tuyệt đối> <acc.js tuyệt đối> mcp serve --workspace <repo>`. Đường dẫn không bao giờ nằm cố định trong registry hay code.

- **Mở ở đâu:** [MCP servers](/library/mcp) và mục **MCP server** ở [Paths & database](/settings/system)
- **CLI / MCP:** `acc mcp serve [--workspace <id>]`, `acc mcp list`, `acc init`, `acc sync`
- **Cài đặt:** Không có
- **Giới hạn:** File MCP của repo đã được git theo dõi không bị ghi. Khi node đổi (nvm) hoặc gói dời chỗ, lệnh cũ hỏng. Hook đầu phiên sửa entry cấp người dùng tự động; file repo cần `acc sync`. Chi tiết ở trang khắc phục sự cố

## Mở dashboard
`acc dashboard` phục vụ dashboard (SPA Vite tĩnh, không gọi mạng ngoài) từ bản đóng gói, nghe tại `127.0.0.1` và mở trình duyệt. Các hành động sync và restore chỉ nhận request tới `127.0.0.1`.

- **Mở ở đâu:** Trình duyệt tại `http://127.0.0.1:3456`
- **CLI / MCP:** `acc dashboard [--port 3456] [--no-open]`; từ clone chạy `pnpm --filter @acc/dashboard build` rồi `acc dashboard`, hoặc `pnpm --filter @acc/dashboard dev` để có hot reload
- **Cài đặt:** `--port` nhận số nguyên từ 1 đến 65535. Mặc định 3456
- **Giới hạn:** Không tự đổi cổng khi cổng bị chiếm. Dashboard chỉ bind `127.0.0.1`. Cần bản cài có thư mục `dashboard/`; trong clone chưa có `apps/dashboard/dist` lệnh in hướng dẫn build thay vì mở dashboard. `apps/dashboard` là giao diện mặc định; `apps/web` vẫn nằm trong repo chỉ để tham chiếu cũ

## Cài dashboard như một ứng dụng
Dashboard có web app manifest nên trình duyệt cho cài nó thành cửa sổ riêng, không có thanh địa chỉ. Không có service worker: ứng dụng vẫn cần dashboard đang chạy.

- **Mở ở đâu:** Chrome hoặc Edge: nút cài đặt ở cuối thanh địa chỉ (hoặc menu ⋮ > Cast, save and share > Install page as app). Safari: File > Add to Dock
- **CLI / MCP:** Không có
- **Cài đặt:** Không có
- **Giới hạn:** Ứng dụng gắn với origin gồm cả cổng (ví dụ `127.0.0.1:3456`). Đổi `--port` thì trình duyệt coi là ứng dụng khác và bạn phải cài lại

## Chưa có
- `acc sync --adopt` để đưa file đã commit vào quản lý của ACC. `acc sync` không có cờ này; file đã commit luôn là `tracked-skipped`.
