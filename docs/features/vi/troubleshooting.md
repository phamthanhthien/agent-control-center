---
title: Khắc phục sự cố
order: 16
icon: wrench
summary: Đọc kết quả acc doctor, xử lý drift, lệnh MCP cũ, hook không chạy và các lỗi thường gặp.
---

# Khắc phục sự cố

Bắt đầu bằng `acc doctor`, hoặc trang Health trong dashboard (cùng các kiểm tra). Mỗi dòng bắt đầu bằng `ok`, `warn` hoặc `fail` và nói cách sửa.

## acc doctor
Lệnh in các kiểm tra theo thứ tự: phiên bản Node, registry đang dùng và nguồn của nó, `acc.config.yaml` và registry, công cụ (tools), máy đã `acc init` chưa, script hook, hook Cursor và Claude Code chạy trùng, công tắc rule và skill lưu trong DB, entry MCP, kiro-cli, Spec Kit, `acc` chạy từ cache npx, profile không có cấu hình, và hook im lặng.

- **Mở ở đâu:** [Health](/settings/health)
- **CLI / MCP:** `acc doctor`, `acc lint`
- **Cài đặt:** `--registry <dir>`, `ACC_REGISTRY`, `ACC_ROOT` đổi registry được kiểm
- **Giới hạn:** `acc doctor` không tự sửa gì, chỉ báo. Ngưỡng hook im lặng là 24 giờ

### Các dòng thường gặp

| Dòng | Ý nghĩa và cách sửa |
| --- | --- |
| `fail node <v> needs >=22.16` | Nâng Node lên 22.16 trở lên |
| `warn machine not initialized (acc init)` | Chạy `acc init` |
| `warn hook script not installed (acc hooks install)` | Chạy `acc hooks install` |
| `warn hook script is outdated (acc hooks install)` | Chạy lại `acc hooks install` sau khi nâng gói |
| `warn root ..., not the registry packaged with this install` | `accPath` trong `machine.yaml` trỏ vào thư mục khác; xoá nó hoặc đặt về `pack/` của gói |
| `warn mcp ... command ... is not executable` | Node đã dời hoặc bị xoá; chạy `acc init` (file cấp người dùng) hoặc `acc sync` (file repo) |
| `warn mcp ... script ... does not exist` | `acc.js` không còn ở đường dẫn đã ghi; sửa như dòng trên |
| `warn mcp ... runs bare "acc" and it is not on PATH` | Đưa `acc` vào PATH (`npm i -g @ptthien/acc`) hoặc chạy `acc init` / `acc sync` để ghi đường dẫn tuyệt đối |
| `warn acc runs from the npx cache` | Cài bằng `npm i -g @ptthien/acc` |
| `warn ... ACC hooks are installed for Cursor and Claude Code` | Cursor cũng đọc file hook của Claude nên sự kiện chạy hai lần; gỡ một bên bằng `acc hooks uninstall <ws> --target claude-code` |
| `warn ... Cursor hooks are only in ~/.cursor/hooks.json` | Phiên vẫn được ghi, nhưng hook re-sync cần file của dự án: `acc hooks install <ws> --target cursor` |
| `warn hooks ... installed, no event ever arrived` | Hook đã cài nhưng chưa có sự kiện; xem mục hook không chạy |
| `warn hooks ... last event ... (over 24 h ago)` | Không có sự kiện hơn 24 giờ |
| `warn speckit ...: ...` | Chạy `acc speckit install <repo>` |

## Health trong dashboard
Trang **Health** hiển thị kết quả của `acc doctor` cùng bốn số: **Workspaces**, **Sessions today**, **MCP calls today**, **Open drift**. Nút **Run doctor** chạy lại các kiểm tra. Dòng nào không có tiền tố `ok`, `warn`, `fail` được coi là cảnh báo để không ẩn gì.

- **Mở ở đâu:** [Health](/settings/health), menu **Settings** > **Health**
- **CLI / MCP:** `acc doctor`
- **Cài đặt:** Không có
- **Giới hạn:** Chỉ nhận request tới `127.0.0.1`. "Hôm nay" tính từ nửa đêm theo giờ máy

## Drift và `acc restore`
ACC lưu hash của mỗi file nó ghi. Nếu file trên đĩa khác hash thì đó là drift. `acc status` liệt kê từng file với trạng thái `managed`, `drift`, `missing`, `tracked-skipped` hoặc `kept-modified`. `acc restore` chạy lại sync cho repo và ghi lại nội dung từ registry.

- **Mở ở đâu:** [Overview](/) (thẻ **Edited by hand** với nút **Review**) dẫn tới tab `drift` của trang repo trong [Workspaces](/workspaces), nơi có nút **Restore all**
- **CLI / MCP:** `acc status [repo]`, `acc restore [repo]`, `acc sync [repo] --dry-run`
- **Cài đặt:** Không có
- **Giới hạn:** Restore ghi đè các file ACC quản lý đã bị sửa tay (trừ file đã nằm trong git, báo `tracked-skipped`, và link hay file bị sửa tay mà ACC không thay, báo `kept-modified`). Chạy `acc sync <repo> --dry-run` trước nếu muốn xem. Muốn giữ chỉnh sửa, đưa nó vào registry (rule, skill) thay vì sửa file sinh ra. Sự kiện drift lưu trong bảng `drift_events` và hiện ở tab drift của trang repo

## Khôi phục file cấu hình từ bản sao lưu

Dùng `acc config backups <path>` để liệt kê các bản sao của file và `acc config diff <path>` để xem thay đổi. Khôi phục bằng `acc config restore <path>`. Thêm `--id <id>` vào lệnh diff hoặc restore để chọn một bản cụ thể. Lệnh restore hỏi xác nhận, sao lưu file hiện tại nếu có, rồi cho biết `acc sync --user --dry-run` có định sửa lại file vừa khôi phục hay không.

- **Mở ở đâu:** Trong terminal
- **CLI / MCP:** `acc config backups [<path>] [--json] [--rescan]`, `acc config diff <path> [--id <id>]`, `acc config restore <path> [--id <id>] [--yes]`
- **Cài đặt:** Các bản sao nằm trong `<ACC_HOME>/backups/`. Thêm `--rescan` khi liệt kê để tìm cả bản ngoài chỉ mục. Truyền đường dẫn gốc để tìm bản sao lưu kiểu cũ của file
- **Giới hạn:** Diff có thể hiển thị bí mật trong cấu hình. Dùng `--yes` để xác nhận khôi phục trong script

## Lệnh MCP cũ
Sau khi nâng Node dưới nvm hoặc dời gói, lệnh đã ghi trong file MCP trỏ tới đường dẫn không còn. Hook đầu phiên so entry cấp người dùng với `~/.acc/bin/acc-cli.json` và tự ghi lại entry khi lệnh hoặc script thiếu hay khác. Hook chỉ chạm vào entry `agent-control-center` ở bốn file người dùng, không động tới file repo, file đã nằm trong git hay server khác.

- **Mở ở đâu:** [Health](/settings/health), các dòng `mcp`
- **CLI / MCP:** `acc init` (file người dùng), `acc sync <repo>` (file repo), `acc sync --user`, `acc doctor`
- **Cài đặt:** Nhật ký sửa ở `~/.acc/mcp-repair.log`; `acc init`, `acc sync --user` và `acc hooks install` ghi lại `acc-cli.json`
- **Giới hạn:** Hook cũng chạy bằng đường dẫn node tuyệt đối; nếu node đó mất, hook không chạy và không có gì tự sửa. Khi đó chạy `acc init` từ một bản cài còn hoạt động. Entry `acc` trần được giữ nguyên. Sau khi hook sửa, khởi động lại agent hoặc MCP server để nạp

## Hook không chạy
Hook ghi phiên và chạy lại sync. Nếu trang Sessions trống hay không có sự kiện mới, kiểm tra theo thứ tự.

- **Mở ở đâu:** [Hooks](/library/hooks) và [Health](/settings/health)
- **CLI / MCP:** `acc hooks status [--json]`, `acc hooks install [ws...|--all] [--target t]`, `acc hook <target> <native>` (thử một payload bằng tay), `acc sessions ingest`
- **Cài đặt:** `acc telemetry on|off`; `kiroCliAgent` trong `machine.yaml` cho kiro-cli
- **Giới hạn:** Các nguyên nhân thường gặp:
  - Telemetry tắt: chạy `acc telemetry` để xem, `acc telemetry on` để bật.
  - Chưa cài hook hoặc script cũ: `acc hooks install`.
  - kiro-cli 3 trở lên đọc hook từ agent config, không đọc `.kiro/hooks/*.json`: chọn agent bằng `acc hooks install --target kiro --kiro-agent <name>`. Doctor báo `kiro-cli hooks are off` khi chưa chọn.
  - Kiro IDE chỉ chạy hook trong workspace đã tin cậy (trusted).
  - Repo bị `disabled` hoặc chưa đăng ký: hook re-sync dùng `--if-registered` nên bỏ qua.
  - Node dùng trong hook đã mất: chạy lại `acc hooks install`.

## Phiên bản Node và FTS5
Lệnh memory cần SQLite có FTS5. Node 22.13 đến 22.15 có `node:sqlite` nhưng thiếu FTS5, lệnh báo: "ACC needs a Node build whose SQLite has FTS5 (Node 22.16 or newer...)". `bin/acc.js` còn chặn Node cũ hơn 22.16 ngay khi khởi động.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `node --version`, `acc doctor`, `acc memory doctor`
- **Cài đặt:** `.nvmrc` ở gốc repo, `engines.node >= 22.16.0` của gói
- **Giới hạn:** Sau khi nâng Node, MCP entry có thể trỏ vào node cũ; chạy `acc init` (xem mục lệnh MCP cũ)

## Lỗi thường gặp
Các thông báo lỗi và nguyên nhân từ code.

- **Mở ở đâu:** Không có
- **CLI / MCP:** Xem bảng dưới
- **Cài đặt:** Không có
- **Giới hạn:** Bảng chỉ liệt kê thông báo có trong code

| Thông báo | Nguyên nhân và cách sửa |
| --- | --- |
| `<id> is disabled: run acc workspace enable <id> first` | Workspace đang tắt; chạy `acc workspace enable <id>` |
| `No database at <file>. Run acc init.` | Chưa có `acc.db`; chạy `acc init` |
| `Run acc init first.` | Cần `machine.yaml` để đổi thiết lập agent hoặc `experimental` |
| `Pass --workspace <id>` | `acc content on|off` không tìm ra workspace từ thư mục hiện tại |
| `Unknown workspace: <id>` | Id chưa đăng ký; chạy `acc sync <repo>` hoặc xem `acc workspace deleted` |
| `--registry needs a folder with acc.config.yaml and registry/` | Truyền đường dẫn tới thư mục có hai thứ đó |
| `Port <n> is already in use` | Dùng `acc dashboard --port <khác>` |
| `ACC only accepts requests from 127.0.0.1` | Hành động sync, restore hay doctor bị từ chối vì host không phải localhost; mở dashboard bằng `127.0.0.1` |
| `acc needs Node.js 22.16.0 or newer` | Nâng Node (ví dụ `nvm install 22`) |
| `acc is not built` | Trong clone, chạy `pnpm --filter @ptthien/acc build` |
| `This deletes stored session content ... Re-run with --yes to confirm.` | Thêm `--yes` nếu chắc chắn |
