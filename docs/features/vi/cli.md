---
title: Tham chiếu CLI
order: 12
icon: term
summary: Mọi lệnh `acc`, lệnh con, cờ, biến môi trường và mã thoát của CLI.
---

# Tham chiếu CLI

Trang này liệt kê mọi lệnh của `acc` theo nhóm, lấy từ `CLI_HELP` và các `*_USAGE` trong `packages/cli/src`. Lệnh không có tham số hoặc có cờ `--help` / `-h` in ra bảng trợ giúp. Lệnh không tồn tại in `Unknown command` và thoát với mã 1.

## Tùy chọn toàn cục và biến môi trường

Mô tả: `--registry <dir>` (hoặc `--registry=<dir>`) chọn thư mục gốc ACC (thư mục có `acc.config.yaml` và `registry/`) cho lệnh đang chạy. Cờ này được gỡ khỏi danh sách tham số và ghi vào `ACC_REGISTRY`, nên tiến trình con cũng thấy nó. Xem thêm [Cài đặt](./install.md) và [Cài đặt chung](./settings.md).

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc --registry <dir> <lệnh>`, `acc --help`
- **Cài đặt:** Thứ tự tìm thư mục gốc ACC: (1) `ACC_REGISTRY`, rồi `ACC_ROOT`, nếu đặt thì thư mục đó phải có `acc.config.yaml`, nếu không lệnh báo lỗi; (2) `accPath` trong `<ACC_HOME>/machine.yaml`; (3) bản đóng gói `pack/` trong package; (4) đi ngược từ thư mục hiện tại; (5) bản clone chứa module đang chạy. Biến khác: `ACC_HOME` (mặc định `~/.acc`, chứa `acc.db`, `machine.yaml`, `tools/`, `archify/`, `project/`), `ACC_WEB_URL` (địa chỉ dashboard mà `acc run` dùng để in link duyệt quyền, mặc định `http://127.0.0.1:3456`).
- **Giới hạn:** `--registry` cần một giá trị không bắt đầu bằng `--`, nếu không lệnh báo lỗi `--registry needs a folder with acc.config.yaml and registry/`. `ACC_REGISTRY` thắng `ACC_ROOT` khi cả hai cùng đặt.

## `acc init`

Mô tả: Tạo `machine.yaml` và `acc.db` trong `ACC_HOME`, rồi cài mục MCP ở mức người dùng cho mọi target đang bật. Xem [Cài đặt](./install.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc init` | Ghi thông tin máy, rồi chạy cài đặt cấp người dùng (một mục MCP, hook, rule handoff trong thư mục home) |
| `acc init --no-user` | Chỉ ghi thông tin máy, bỏ qua cài đặt cấp người dùng |
| `acc init --dry-run` | Chỉ áp dụng cho bước cài cấp người dùng: in kết quả mà không ghi |

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc init`
- **Cài đặt:** `ACC_HOME`, `ACC_ROOT`, `ACC_REGISTRY`
- **Giới hạn:** Nếu bước cài cấp người dùng lỗi, lệnh in `user install skipped: ...` ra stderr và vẫn giữ phần ghi thông tin máy. Chạy lại không đổi gì khi mọi thứ đã khớp.

## `acc sync`

Mô tả: Ghi rule, skill, prompt và cấu hình MCP vào repo theo định dạng của từng agent, và ghi hash để phát hiện drift. Xem [Workspace](./workspaces.md) và [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc sync [repo]` | Sync repo (mặc định thư mục hiện tại) |
| `acc sync [repo] --dry-run` | In danh sách file sẽ đổi, không ghi |
| `acc sync [repo] --quiet` | Không in gì, kể cả lỗi (lỗi bị nuốt) |
| `acc sync [repo] --if-registered` | Bỏ qua nếu repo chưa đăng ký hoặc workspace đang tắt |
| `acc sync [repo] --tools codegraph,archify` | Chọn tool cho workspace (cũng nhận `--tools=a,b`) |
| `acc sync [repo] --skip-tools` | Không đụng tới lớp tool |
| `acc sync --user` | Cài một lần trong thư mục home cho mọi repo (Cursor, Kiro), không cần `[repo]` |
| `acc sync --user --dry-run` | Như trên nhưng không ghi |

- **Mở ở đâu:** [Workspaces](/workspaces), nút sync trên trang repo
- **CLI / MCP:** `acc sync`; MCP có `sync_status`
- **Cài đặt:** `defaults.delivery` (`local` hoặc `commit`), `defaults.link`, `defaults.inject` trong `acc.config.yaml`
- **Giới hạn:** Workspace mới trên terminal có TTY (không `--quiet`, không `--dry-run`) được hỏi bật tool nào. Sau khi sync thật, lệnh bảo đảm handoff và đối chiếu các bản nháp đã promote. `acc sync --user --quiet` không in gì. File đã được git theo dõi không bị ghi.

## `acc status`

Mô tả: Liệt kê trạng thái từng file ACC quản lý trong repo (khớp hash hay drift). Xem [Workspace](./workspaces.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc status [repo]` | In `<trạng thái> <đường dẫn>` mỗi file; `no managed files` nếu rỗng |

- **Mở ở đâu:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc status`
- **Cài đặt:** Không có
- **Giới hạn:** Chỉ đọc, không sửa file.

## `acc restore`

Mô tả: Khôi phục các file ACC quản lý về nội dung đã ghi, bỏ chỉnh sửa tay. Xem [Workspace](./workspaces.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc restore [repo]` | Khôi phục file bị drift, in `restored <workspace> (<n> files)` |

- **Mở ở đâu:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc restore`
- **Cài đặt:** Không có
- **Giới hạn:** Không có cờ `--dry-run` riêng cho lệnh này.

## `acc workspace`

Mô tả: Tắt, bật, xóa và khôi phục workspace đã đăng ký, và bật chế độ chỉ dùng project. Xem [Workspace](./workspaces.md).

Mô tả: Tắt, bật, xóa, khôi phục và gộp workspace đã đăng ký. Xem [Workspace](./workspaces.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc workspace disable <id>` | Ngừng sync repo, file giữ nguyên |
| `acc workspace enable <id>` | Sync lại |
| `acc workspace delete <id> --yes` | Gỡ file ACC đã ghi vào repo, bỏ khỏi hook, ẩn session, memory và lịch sử trong 30 ngày rồi xóa hẳn |
| `acc workspace undelete <id>` | Đưa workspace đã xóa quay lại trong 30 ngày (sau đó chạy `acc sync <repo>`) |
| `acc workspace deleted` | Liệt kê workspace đã xóa, ngày xóa và ngày xóa hẳn |
| `acc workspace set <id> [--project-only on\|off] [--keep <mục,...>] [--yes]` | Chế độ chỉ dùng project: agent chỉ nhận rule, skill và memory của chính repo. Hiện cài đặt, hoặc xem trước bản sync (token và file theo agent), hỏi, lưu rồi sync. Xem [Chế độ chỉ dùng project](./workspaces.md#chế-độ-chỉ-dùng-project) |
| `acc workspace merge <from> <to> [--only <cats>] [--dry-run] [--json] [--keep-source]` | Chuyển dữ liệu của workspace cũ sang workspace mới sau khi sao lưu database. `--only` nhận danh sách phân cách bằng dấu phẩy gồm `memories`, `profile`, `handoffs`, `sessions`, `drift`, `history`, `switches`, `speckit`. `--dry-run` chỉ in kế hoạch, không đổi gì. `--use-source <conflicts>` giữ phía cũ ở chỗ cả hai bên đều có cài đặt. `--remove-source --yes` xóa luôn workspace cũ |

- **Mở ở đâu:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc workspace disable`, `acc workspace enable`, `acc workspace delete`, `acc workspace undelete`, `acc workspace deleted`, `acc workspace set`, `acc workspace merge`
- **Cài đặt:** Không có
- **Giới hạn:** Thùng rác giữ 30 ngày (`TRASH_DAYS`). `acc workspace delete` cần `--yes` (xem mục mã thoát). Id không biết thì báo lỗi `Unknown workspace`. Thiếu id hoặc lệnh con sai thì in cách dùng. `acc workspace merge` từ chối gộp một workspace vào chính nó, báo lỗi khi tên nhóm hoặc xung đột không hợp lệ, và `--remove-source` cần `--yes`. Chi tiết: [Gộp workspace](./workspaces.md).

## `acc budget`

Mô tả: Cho biết ACC đưa bao nhiêu token vào context của từng agent ở một workspace, và chuyển rule, skill sang nạp theo yêu cầu. Xem [Workspaces](./workspaces.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc budget [workspace] [--agent <id>] [--json] [--fresh]` | Token theo agent và phần, 10 mục nặng nhất và cảnh báo. `--fresh` bỏ qua bộ nhớ đệm |
| `acc budget on-demand <rule\|skill> <id> [--workspace <id>] [--yes]` | Ngừng ghi file; agent nạp qua MCP. Hiện bản xem trước, hỏi rồi sync |
| `acc budget restore <rule\|skill> <id> [--workspace <id>] [--yes]` | Ghi lại file |
| `acc budget disable <rule\|skill> <id> [--workspace <id>] [--yes]` | Tắt mục đó cho workspace (giống `acc rule off <id> --workspace <id>`) |
| `acc budget thresholds [--set rules=5000 --set total=15000] [--reset]` | Xem hoặc sửa giới hạn (0 là tắt một giới hạn) |
| `acc budget help` | In cách dùng |

- **Mở ở đâu:** [Workspaces](/workspaces) → tab **Context budget**; [Context budget](/settings/budget) cho giới hạn
- **CLI / MCP:** `acc budget`, `acc budget on-demand`, `acc budget restore`, `acc budget disable`, `acc budget thresholds`, `acc budget help`; MCP `get_rules` và `get_skill` phục vụ những gì nạp theo yêu cầu
- **Cài đặt:** giới hạn trong `acc.db` (`context_budget_settings`); `defaults.contentMode` quyết định rule và skill nào là file
- **Giới hạn:** Workspace là id, đường dẫn hoặc thư mục hiện tại. Không có terminal và không có `--yes` thì thay đổi chỉ in bản xem trước. Rule bị khoá không chuyển được. Số token là heuristic (sai lệch khoảng ±25%).

## `acc install`

Mô tả: Cài skill, rule, prompt hoặc MCP server từ URL GitHub, link `SKILL.md`, lệnh `npx`, MCP JSON, đường dẫn cục bộ hoặc file nén, sau một bản xem trước. Mục bị gỡ hoặc thay thế vào thùng rác 30 ngày. Xem [Library](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc install <input> [--workspace <id,...>] [--on-demand] [--select <kind:id,...>] [--rename <kind:id=new-id>] [--replace <kind:id>] [--dry-run] [--yes] [--json] [--sync]` | Đọc nguồn, in bản xem trước (file, token, agent, an toàn, xung đột), hỏi rồi cài. `--dry-run` chỉ xem trước. `--json` cần `--yes` hoặc `--dry-run`. Hãy đặt lệnh `npx` hoặc MCP JSON trong dấu nháy |
| `acc install list [--json]` | Những gì đã cài, từ đâu, và mục nào có bản cập nhật |
| `acc install check [--force] [--json]` | Hỏi nguồn xem có bản mới không (mỗi mục tối đa một lần mỗi ngày, `--force` bỏ qua giới hạn đó) |
| `acc install update <kind:id> [--yes]` | Hiện diff, hỏi rồi thay mục. Bản cũ vào thùng rác |
| `acc install help` | In cách dùng |

- **Mở ở đâu:** [Library › Installed](/library/installed) và ô ở đầu Library
- **CLI / MCP:** `acc install`, `acc install list`, `acc install check`, `acc install update`, `acc install help`. Không có tool MCP.
- **Cài đặt:** `<ACC_HOME>/library/` (nội dung và `installed.json`); `ACC_INSTALL_CODELOAD_URL`, `ACC_INSTALL_RAW_URL`, `ACC_INSTALL_API_URL` thay host GitHub
- **Giới hạn:** Không có gì tải về bị chạy: lệnh `npx` và MCP JSON chỉ được phân tích và lưu. Không có terminal và không có `--yes` thì lệnh chỉ in bản xem trước và không cài gì. Xung đột với registry không thay thế được, chỉ đổi tên. Thay thế cần `--replace <kind:id>` và `--yes`. `--sync` chạy `acc sync` cho các workspace đã chọn (mọi workspace nếu cài global).

## `acc uninstall`

Mô tả: Chuyển mục mà quick install đã thêm vào thùng rác. Xem [Library](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc uninstall <kind:id> [--yes]` | Hỏi, rồi chuyển mục vào thùng rác và gỡ công tắc workspace của nó. `kind` là `skill`, `rule`, `prompt` hoặc `mcp` |

- **Mở ở đâu:** [Library › Installed](/library/installed)
- **CLI / MCP:** `acc uninstall`. Không có tool MCP.
- **Cài đặt:** Không có
- **Giới hạn:** chỉ các mục do `acc install list` liệt kê. Sau đó chạy `acc sync` để gỡ mục khỏi repo. Khôi phục bằng `acc trash restore`.

## `acc trash`

Mô tả: Liệt kê, khôi phục và dọn thùng rác thư viện của các mục đã cài. Nó tách biệt với thùng rác workspace của `acc workspace delete`. Xem [Library](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc trash list [--json]` | Các mục trong thùng rác, lý do và ngày hết hạn khôi phục |
| `acc trash restore <trash-id>` | Đặt mục lại cùng công tắc của nó |
| `acc trash purge [--all] [--yes]` | Xoá mục quá 30 ngày; `--all` xoá tất cả (hỏi trước) |

- **Mở ở đâu:** [Library › Trash](/library/trash)
- **CLI / MCP:** `acc trash list`, `acc trash restore`, `acc trash purge`. Không có tool MCP.
- **Cài đặt:** 30 ngày là cố định
- **Giới hạn:** khôi phục thất bại khi mục cùng tên đã tồn tại lại hoặc sau 30 ngày. Chạy `acc sync` sau khi khôi phục.

## `acc tools`

Mô tả: Quản lý tool (CodeGraph, Archify, Spec Kit, Figma MCP...) cài ở `<ACC_HOME>/tools/<id>/` theo phiên bản ghim. Xem [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc tools list [--workspace <id>]` | Tool trong registry, trạng thái trên máy và trong workspace |
| `acc tools install <id>` | Cài phiên bản ghim (Spec Kit cần `uv`, ACC không tự cài) |
| `acc tools enable <id...> [--workspace <id>]` | Bật tool cho workspace và sync |
| `acc tools disable <id...> [--workspace <id>] [--delete-data] [--yes]` | Tắt tool; `--delete-data` xóa luôn `.acc/codegraph` (hỏi, hoặc dùng `--yes`) |
| `acc tools help` | In cách dùng |

- **Mở ở đâu:** [Tools](/library/tools); hộp thoại **Add workspace** và tab Tools của workspace
- **CLI / MCP:** `acc tools list`, `acc tools install`, `acc tools enable`, `acc tools disable`, `acc tools help`; MCP có `acc_search_tool` và `acc_call_tool` cho tool `gateway: true`
- **Cài đặt:** `registry/tools/<id>.yaml` (phiên bản, cách cài, quyền riêng tư)
- **Giới hạn:** Id tool lạ in `Unknown tool` kèm cách dùng. Hỏi xác nhận chỉ chạy khi có terminal; không có terminal thì mặc định là không.

## `acc archify`

Mô tả: Dựng sơ đồ kiến trúc của các workspace đã đăng ký vào `~/.acc/archify`. Xem [Workspace](./workspaces.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc archify build` | Dựng sơ đồ mọi workspace và trang overview |
| `acc archify build --workspace <id>` | Chỉ dựng workspace này (một id) |

- **Mở ở đâu:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc archify build`
- **Cài đặt:** `<ACC_HOME>/archify/repos/` (nơi lưu), tool `archify` trong registry
- **Giới hạn:** Lệnh con khác `build` in `Usage: acc archify build [--workspace <id>]` và thoát mã 1. Id không biết thì báo `Unknown workspace`. Mỗi repo in `ok` hoặc `failed`, kèm số module và số import.

## `acc doctor`

Mô tả: Kiểm tra cài đặt: MCP entry, hook, registry đang dùng, phiên bản tool, `acc` trên PATH. Xem [Xử lý sự cố](./troubleshooting.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc doctor` | In từng dòng kiểm tra, dòng `warn ...` là cảnh báo |

- **Mở ở đâu:** [Health](/settings/health)
- **CLI / MCP:** `acc doctor`
- **Cài đặt:** Không có
- **Giới hạn:** Luôn thoát mã 0, kể cả khi có cảnh báo. Nếu bước kiểm tra mở rộng lỗi, lệnh in một dòng `warn extra checks failed: ...` và vẫn in phần còn lại.

## `acc lint`

Mô tả: Kiểm tra registry (rule, skill, agent, prompt) và các công tắc đã lưu. Xem [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc lint` | In từng vấn đề `<file>: <thông báo>`; `ok registry` nếu sạch |

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc lint`
- **Cài đặt:** Không có
- **Giới hạn:** Dòng bắt đầu bằng `warn` là cảnh báo và không làm lệnh thất bại. Có lỗi thì thoát mã 1.

## `acc dashboard`

Mô tả: Mở dashboard web ở `127.0.0.1`. Xem [Cài đặt](./install.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc dashboard` | Chạy dashboard ở cổng 3456 và mở trình duyệt |
| `acc dashboard --port <n>` | Đổi cổng (cũng nhận `--port=<n>`) |
| `acc dashboard --no-open` | Không mở trình duyệt |
| `acc dashboard --help` | In trợ giúp |

- **Mở ở đâu:** [Overview](/)
- **CLI / MCP:** `acc dashboard`
- **Cài đặt:** `--port`, `--no-open`, `--registry`
- **Giới hạn:** Chỉ nghe ở `127.0.0.1`. Cổng phải là số nguyên từ 1 đến 65535. Server chạy từ thư mục `dashboard/` của package npm; trong bản clone dùng `pnpm --filter @acc/web dev`. Tùy chọn lạ báo lỗi `Unknown option for acc dashboard`.

## `acc server`

Description: Chạy server ACC cục bộ (một server cho mỗi ACC home) trên `127.0.0.1`. Hiện chưa có phần nào dùng nó; dashboard, CLI và MCP vẫn đọc trực tiếp database.

| Cú pháp | Tác dụng |
| --- | --- |
| `acc server start` | Chạy server nền và chờ đến khi nó phản hồi |
| `acc server stop` | Dừng server qua endpoint tắt đã xác thực |
| `acc server status` | Hiện pid, cổng và giờ khởi động; mã thoát 3 khi không chạy |
| `acc server run` | Chạy ở foreground (lệnh mà `start` khởi chạy) |
| `acc server help` | In trợ giúp |

- **Mở ở đâu:** Không có (chỉ dùng terminal)
Chế độ đọc: với `ACC_READ_MODE=server`, dashboard hỏi server đang chạy về tổng quan, shell, báo cáo sức khỏe và palette tìm kiếm (client cục bộ có kiểu, timeout 5 giây) và tự đọc database khi server không trả lời. Mặc định là `direct`; đặt lại để quay về. Server đọc registry từ thư mục nơi chạy `acc server start`.

Chế độ ingest: với `ACC_INGEST_MODE=server`, một lượt đọc của dashboard không ingest spool và không quét thư mục spool; server giữ việc ingest và chỉ mục tệp. Ở chế độ `direct` (mặc định) request vẫn ingest trước. Đặt lại thành `direct` để quay về.

Chỉ mục tệp: khi chạy, server lập chỉ mục thư mục spool và registry (đường dẫn, thời gian sửa và kích thước; không bao giờ đọc nội dung tệp). Server theo dõi cả hai thư mục, gộp các sự kiện dồn dập trong 200 ms, chỉ kiểm tra các đường dẫn đã đổi, và quét lại toàn bộ mỗi 60 giây cũng như sau mỗi lỗi theo dõi, tràn sự kiện hoặc thư mục mới. Lần quét lỗi giữ bản chụp tốt gần nhất và thử lại với độ trễ tăng dần. Ở chế độ ingest server, tệp spool thay đổi sẽ chạy ngay một lượt spool. `GET /api/v1/health` trả về `index` (`indexing`, `ready`, `stale` hoặc `error`, bộ đếm thay đổi, số mục và trạng thái từng thư mục gốc, hoặc `null` khi không có chỉ mục).

Cache đọc: server giữ kết quả đọc (tổng quan, phiên, workspace, thư viện, bộ nhớ, insights và các lệnh đọc `/api/v1` khác) trong cache khóa theo thế hệ: `PRAGMA data_version` của cơ sở dữ liệu (đổi khi bất kỳ kết nối nào khác commit, gồm cả ingest của server và các bên ghi trực tiếp như ứng dụng web hoặc CLI) cộng với bộ đếm thay đổi của chỉ mục tệp. Mọi thay đổi xóa toàn bộ mục. Mỗi mục cũng hết hạn sau 10 giây, và các lần đọc giống nhau đồng thời dùng chung một lần nạp. Kết quả lỗi hoặc không khả dụng (`null`) không bao giờ được cache; stamp phiên, báo cáo sức khỏe và bản xuất bộ nhớ luôn đọc trực tiếp. Cache thuộc về một home và không bao giờ dùng chung. Khi có cache, các lệnh đọc mở cơ sở dữ liệu ở chế độ chỉ đọc và không migrate. `GET /api/v1/health` trả về `cache` (số lần trúng, trượt, nạp gộp, vô hiệu hóa, hết hạn, loại bỏ, lỗi, số mục và thế hệ hiện tại).

Cùng cờ này chuyển danh sách Sessions và bộ thăm dò live sang `GET /api/v1/sessions` (trang 50 dòng, lọc bằng SQL, KPI, facet), `GET /api/v1/sessions/:id` (một phiên: dòng, số token, stamp) và `GET /api/v1/sessions/stamp`. Sức khỏe hook vẫn đọc từ tiến trình web, còn chi tiết phiên kèm sự kiện vẫn đọc trực tiếp cho đến slice sau.

Luồng live của phiên đọc các dòng timeline mới từ `GET /api/v1/sessions/:id/events?after=<seq>&limit=<n>` (tối đa 1000 dòng mỗi trang; kết quả gồm `rows`, `last` và `more`). Bảng Changes và Run dock vẫn chạy trong tiến trình web vì dùng trình quản lý ACP và run của tiến trình đó.

Danh sách công tắc Library (rules, skills và dữ liệu sau trang Overview và trang repo) lấy từ GET /api/v1/library/switches?offset=<n>&limit=<n> (skills được phân trang, tối đa 500 mỗi trang; rules, lịch sử và trạng thái Spec Kit luôn đầy đủ). Dữ liệu gọn hơn ở cả hai chế độ: bảng kết quả 3x3 chỉ gửi một lần cho mỗi loại artifact thay vì mỗi dòng, kết quả theo repo được tra từ bảng đó, và cách mỗi tool nhận Spec Kit chỉ gửi một lần cho mỗi repo. Nội dung skill không nằm trong danh sách này; trang chi tiết đọc theo yêu cầu.

Trang Prompts, Agents và Tools của Library lấy từ GET /api/v1/library/prompts và GET /api/v1/library/agents và GET /api/v1/library/tools (nội dung, tên placeholder và các target đang bật theo thứ tự hiển thị, trạng thái tool và công tắc theo workspace). Chi tiết rule và chi tiết skill tạm thời vẫn chạy trong tiến trình web; nội dung skill vốn đã được trang chi tiết đọc theo yêu cầu. Các trang Memory (danh sách theo bộ lọc trên URL, 50 mục mỗi trang, chi tiết memory, tab Memory của repo, cài đặt Memory, danh sách Memory đã nạp của một session) và file export lấy từ GET /api/v1/memory/list, /memory/items/:id, /memory/repos/:id, /memory/settings, /memory/sessions/:id/recalls và /memory/export; phần dựng dữ liệu dùng chung trong @acc/db nên hai đường trả cùng một kết quả. Thao tác ghi Memory vẫn chạy trong tiến trình web. Trang Insights và file CSV của nó lấy từ GET /api/v1/insights?from=&to= (một khoảng ngày theo giờ local), còn cài đặt Budget và xu hướng Budget của workspace lấy từ GET /api/v1/budget/thresholds và /budget/trend/:id; phần dựng xu hướng dùng chung trong @acc/db. Trang cài đặt hệ thống, dò công cụ ở onboarding và chính báo cáo budget vẫn chạy trong tiến trình web (cần host của request, version gói web và sync plan). Settings > AI tools lấy từ GET /api/v1/integrations/targets, Library > MCP và Hooks lấy từ /integrations/mcp, trang preset Spec Kit lấy từ /speckit và các extension lấy từ /speckit/extensions; phần dựng dữ liệu dùng chung trong @acc/cli. Trang Threads lấy từ GET /api/v1/threads, thẻ Handoff của workspace và của session lấy từ /handoffs/repos/:id và /handoffs/repos/:id/sessions/:session, còn công tắc handoff trong Settings lấy từ /handoffs/switches; phần dựng dữ liệu dùng chung trong @acc/db. Tiến trình web vẫn đưa spool vào database trước khi đọc handoff, giống chế độ direct. Agent console vẫn chạy trong tiến trình web. Các trang Monitor, Search và Settings đọc tóm tắt registry và config (rules, skills, prompts, agents, targets, MCP server, hooks, profiles; không có nội dung) từ GET /api/v1/catalog; server trả từ cache theo generation nên request trang không quét registry. Agent console lấy prompts từ /library/prompts. Phần dựng dữ liệu dùng chung trong @acc/server (buildCatalogReport) nên hai đường trả cùng dữ liệu.

Luồng phiên trực tiếp (GET /api/live/stream) cũng có thể đến từ server. Với `ACC_READ_MODE=server`, handler của dashboard làm proxy luồng từ GET /api/v1/live/stream: trình duyệt chỉ nói chuyện với dashboard (cùng origin), handler thêm credential của server, và token không bao giờ xuất hiện trong URL, frame hay JavaScript của trình duyệt. Request mang `Origin` của site khác bị từ chối. Các frame giống luồng trực tiếp (`event`, `update`, `session`, comment heartbeat, `retry`), thêm hai điểm: id sự kiện có dạng `<epoch>:<seq>` (epoch mới sau mỗi lần server khởi động), và client nối lại bằng id của epoch khác sẽ nhận một frame `resync` để trang tải lại dữ liệu. Sự kiện được phát lại từ database theo seq nên không mất gì khi khởi động lại. Client để quá 256 chunk chưa đọc sẽ bị ngắt và tự nối lại. Đóng tab hoặc hủy request sẽ đóng luồng upstream và giải phóng đăng ký; một luồng đang mở được tính là hoạt động nên server không thoát vì idle. Nếu server không trả lời, dashboard tự phục vụ luồng từ hub của mình như trước. Hub của server kiểm tra database mỗi nhịp và ngay sau khi ingest commit; nó không ingest.

Luồng huy hiệu phê duyệt ACP (GET /api/acp/stream không có `?session`) cũng đến từ server theo cách tương tự, qua GET /api/v1/acp/approvals/stream: frame `event: approvals` chứa các thẻ đang chờ (đọc database chỉ-đọc, chỉ khi `experimental.acp` bật), gửi khi kết nối và chỉ gửi lại khi có thay đổi; một timer chung phục vụ mọi client và dừng khi client cuối rời đi. Luồng có chỉ định phiên (`?session=<id>`) vẫn ở tiến trình dashboard, vì các ACP host cho biết trạng thái host của phiên chạy ở đó. Nếu server không trả lời, hub của dashboard phục vụ huy hiệu như trước.

Chế độ ghi (họ đầu tiên, giới hạn ngân sách): với `ACC_WRITE_MODE=server`, dashboard lưu và đặt lại giới hạn ngân sách ngữ cảnh (Cài đặt, Ngân sách ngữ cảnh) qua server đang chạy (PUT và DELETE /api/v1/budget/thresholds, số nguyên 0 đến 10000000, bearer token, kiểm tra Host và Origin chính xác như mọi route). Server trả 503 cho đến khi có dịch vụ ghi, và dashboard tự ghi database khi không có server nào trả lời, nên rollback chỉ cần bỏ biến này. Các họ ghi khác sẽ chuyển sang cùng cờ này ở các slice sau.

Chế độ ghi (họ thứ hai, công tắc bộ nhớ và bật/tắt workspace): với `ACC_WRITE_MODE=server`, dashboard đặt các công tắc bộ nhớ enabled, inject, confirmed_only và vectors qua `PUT /api/v1/memory/switch` (body `{workspace, key, on}`, `*` là mọi repo) và bật hoặc tắt workspace qua `PUT /api/v1/workspaces/enabled (body {id, enabled})` (404 nếu id không có). Cùng kiểm tra token, Host và Origin, trả 503 khi chưa có write services, ghi trực tiếp khi server không trả lời. Xóa workspace và đổi tool chạm file repo nên vẫn ở tiến trình web.

Chế độ ghi (họ thứ ba, cài đặt memory và thao tác hàng loạt): với `ACC_WRITE_MODE=server` dashboard đặt các cài đặt trích xuất và review llm_provider, daily_llm_limit, auto_review và review_daily_limit qua `PUT /api/v1/memory/setting` (body `{workspace, key, value}`, `null` là bỏ ghi đè, giới hạn là số nguyên 0 đến 500) và chạy approve, reject, pin, unpin, archive, restore, forget, delete, clear-proposal và still-true trên 1 đến 200 memory qua `POST /api/v1/memory/bulk` (body `{op, ids}`). Một memory lỗi trả 200 kèm thông báo và dashboard hiển thị nó; các memory trước đó vẫn đã xong. Cùng kiểm tra token, Host và Origin, 503 khi thiếu dịch vụ ghi, tự ghi trực tiếp khi server không trả lời. Import, promote và review vẫn ở tiến trình web.

Chế độ ghi (họ thứ tư, memory item): với `ACC_WRITE_MODE=server` dashboard thêm, sửa, gộp, khôi phục phiên bản của memory, xử lý một cặp trong To review và lưu profile repo qua `POST /api/v1/memory/item` (body `{op, ...}` với op `add`, `edit`, `merge`, `restore-version`, `resolve-conflict` hoặc `profile`; văn bản tối đa 2000 ký tự, id được kiểm tra). Khi database từ chối, trả 200 với `status: failed` và thông báo. Cùng kiểm tra token, Host và Origin, 503 khi thiếu dịch vụ ghi, tự ghi trực tiếp khi server không trả lời.

Chế độ ghi (họ thứ năm, bảo trì memory): với `ACC_WRITE_MODE=server` dashboard dọn các memory đã forget, quét graph repo, bỏ qua gợi ý promote ("Not now") và áp dụng đề xuất review của LLM (viết lại hoặc gộp) qua `POST /api/v1/memory/maintenance` (body `{op}` với op `purge` hoặc `scan-graph`, hoặc `{op, id}` với op `dismiss-promotion` hoặc `apply-review`; id được kiểm tra). Khi database từ chối, trả 200 với `status: failed` và thông báo. Cùng kiểm tra token, Host và Origin, 503 khi thiếu dịch vụ ghi, tự ghi trực tiếp khi server không trả lời. Import (tới 2 MB, vượt giới hạn payload 1 MiB), promote (ghi bản nháp vào registry) và lệnh gọi review LLM vẫn ở tiến trình web.

Chế độ ghi (họ thứ sáu, spec flow và archive session): với `ACC_WRITE_MODE=server` dashboard lưu lựa chọn spec flow qua `POST /api/v1/spec-flow` (body `{op: "switch", workspaceId, featureId, nodeKey, value}` với value `on`, `off` hoặc `null` để về mặc định, hoặc `{op: "assign", workspaceId, featureId, nodeKey, agent}` với `nodeKey` rỗng cho cả flow và `agent: null` để bỏ gán) và archive hoặc khôi phục session của trang Agents qua `POST /api/v1/sessions/archive` (body `{op: "archive" | "unarchive", ids}`, 1 đến 200 id; câu trả lời có `count`). Dashboard vẫn kiểm tra workspace và bước có tồn tại trước khi gọi. Cùng kiểm tra token, Host và Origin, 503 khi không có dịch vụ ghi, tự ghi trực tiếp khi server không trả lời. Xóa session (họ thứ tám) dùng POST /api/v1/sessions/delete (body {ids}, 1 đến 200 id; câu trả lời có deleted và efused với lý do live, worktree hoặc unknown). Tiến trình web vẫn loại các session do ACP manager của nó đang chạy trước khi gọi, vì chỉ nó biết chúng; server từ chối mọi session khác chưa kết thúc. Xóa workspace và đổi tool (họ thứ chín) dùng `POST /api/v1/workspaces/delete` (body `{id}`; câu trả lời có `removed`, `kept` và `purgeAfter`) và `POST /api/v1/workspaces/tools` (body `{id, tools, purge}`, tối đa 50 id tool mỗi danh sách; câu trả lời có `messages`). Server chạy cùng bước dọn repo và sync như CLI; khi lỗi trả `{status: "failed", message}` và dashboard hiển thị, không ghi trực tiếp lại. Chế độ project-only (họ thứ mười) dùng `POST /api/v1/workspaces/project-only` (body `{id, on, keep}`, tối đa 500 mục giữ lại thuộc loại rule, skill, prompt hoặc memory; câu trả lời có `message`); server lưu chế độ và chạy sync. Phần xem trước vẫn ở tiến trình web vì không ghi gì. Thêm workspace (họ thứ mười một) dùng `POST /api/v1/workspaces/add` (body `{path, delivery, profile, tools?}`, path tối đa 4096 ký tự, delivery là `local` hoặc `commit`, tối đa 50 id tool); server kiểm tra thư mục, đăng ký repo và chạy cùng sync như `acc sync <repo>`, câu trả lời là `{status: "ok", result}` với `result` là kết quả thêm của hộp thoại, thành công hoặc lỗi có mã như `not-git` hay `id-taken`. Trình duyệt thư mục và các tuỳ chọn của hộp thoại vẫn ở tiến trình web. Logic thêm nằm trong `@acc/cli` (`workspace-add`) để web và server dùng chung. Các thay đổi Library không cần bản xem trước (họ thứ mười hai) dùng `POST /api/v1/library` với body `{op: "check-updates", force}`, `{op: "uninstall", key}`, `{op: "restore", id}` hoặc `{op: "purge-trash"}` (key dạng `skill:name`); câu trả lời là `{status: "ok", updates, key}` hoặc `{status: "failed", message}`. Cài đặt và cập nhật vẫn ở tiến trình web vì bản xem trước được giữ trong bộ nhớ của nó. Gộp workspace (họ thứ mười ba) dùng `POST /api/v1/workspaces/merge` (body `{from, to, categories, useSource, disableSource, removeSource}`, danh mục và khóa xung đột lấy từ danh sách gộp cố định); server sao lưu database rồi chạy đúng phép gộp của `acc workspace merge`, câu trả lời là `{status: "ok", summary}` hoặc `{status: "failed", message}`. Danh sách đích và bản xem trước kế hoạch vẫn ở tiến trình web vì chúng không ghi gì.

Chế độ ghi (họ thứ bảy, Settings): với `ACC_WRITE_MODE=server` dashboard lưu công tắc handoff, công cụ tóm tắt handoff và mặc định các bước Spec Kit qua `POST /api/v1/settings` (body `{op: "handoff-switch", workspaceId, key: "enabled" | "inject", value: "on" | "off" | "inherit"}` trong đó `inherit` chỉ dùng cho `workspaceId: "*"`, `{op: "handoff-summarizer", value: "inherit" | "cursor" | "off"}`, hoặc `{op: "flow-default", step, value: "on" | "off"}`). Việc làm mới handoff sau khi đổi công tắc vẫn chạy ở tiến trình web. Cùng kiểm tra token, Host và Origin, 503 khi không có dịch vụ ghi, tự ghi trực tiếp khi server không trả lời.

Thư viện cho các tiến trình khác: `@acc/server-client` (`connectServer`) tìm server của một ACC home qua `server.json`, kiểm tra token và bắt tay phiên bản (phiên bản API, home, tùy chọn phiên bản app) rồi trả client có kiểu. Với callback `start` (`spawnDetachedServer` chạy `acc server run` tách rời, log vào `logs/server.log`) nó khởi động server khi cần và chờ tới hết timeout (mặc định 15 giây). Lỗi là `ServerClientError` có `code` (`not-running`, `start-failed`, `start-timeout`, `incompatible`, `unauthorized`, `invalid-response`); `tryConnectServer` trả null để nơi gọi quay về đọc trực tiếp. Thư viện không bao giờ ghi ra stdout nên an toàn trong MCP stdio server.

Đường nóng của MCP: với `ACC_MCP_MODE=server`, các tool MCP `resume_context`, `save_handoff` và `find_repo` hỏi server của ACC home (POST /api/v1/mcp/resume-context, POST /api/v1/mcp/save-handoff, GET /api/v1/mcp/repos). Khi chưa có server, `acc mcp serve` khởi động một server khi cần và chờ tối đa 5 giây. Khi không gọi được server, server quá cũ hoặc trả lỗi, tool trả lời từ chính tiến trình của nó như trước. Server tự chạy lượt đọc spool dưới ingest lock trước khi đọc hoặc ghi handoff. Mặc định là `direct`.

Cùng cờ này áp dụng cho các tool memory và telemetry: `memory_search`, `memory_save` và `memory_forget` (POST /api/v1/mcp/memory/search, /save và /forget) cùng dòng `mcp_calls` của mỗi lần gọi tool (POST /api/v1/mcp/telemetry, chỉ gửi khi công tắc telemetry bật và không chờ kết quả). Kết nối MCP giữ các id nó đã lưu và gửi kèm khi forget, nên chỉ những memory đó bị xoá hẳn. Khi có lỗi, lời gọi chạy trong tiến trình MCP như trước.

Các tool phía agent dùng cùng cờ cho phần việc với database: `run_command` và `read_run_output` (tìm session và thẻ duyệt), `start_session`, `send_to_session`, `get_session_result` và `list_child_sessions` (dòng session, thẻ và yêu cầu), cùng các tool gateway `acc_search_tool` và `acc_call_tool` (công tắc tool của workspace) gửi mỗi lần đọc hoặc ghi đơn giản tới POST /api/v1/mcp/db-op, một danh sách thao tác có tên cố định. Tiến trình MCP giữ những gì sống và kết thúc cùng kết nối của agent: các lệnh `run_command` đã chạy và các server MCP phía dưới của gateway. ACP host, child broker và run manager giữ kết nối database riêng trong tiến trình sở hữu agent (dashboard, `acc run` hoặc một kết nối MCP), vì chúng ghi ở mỗi cập nhật streaming và phải chạy được khi không có server. Khi có lỗi, thao tác chạy trong tiến trình MCP như trước.

CLI có cờ riêng, `ACC_CLI_MODE=server`. Khi bật, `acc sync` đọc những gì cần (công tắc, load override, chế độ project-only, delivery, lựa chọn tool, file được quản lý) trong một lần gọi và ghi kết quả trong một lần gọi, `acc status` đọc các file được quản lý, và `acc workspace disable|enable|delete|undelete|merge` làm các bước database qua POST /api/v1/cli/db-op, một danh sách thao tác có tên cố định; server được khởi động khi cần bằng chính binary `acc` đó. File trong repo, việc cài tool và prompt vẫn ở tiến trình CLI. Khi không bật cờ, hoặc server không trả lời, các thao tác đó chạy ngay trong tiến trình CLI. `acc budget thresholds`, `acc hooks status`, `acc speckit status`, `acc tools list|enable|disable`, `acc sessions archive|unarchive|delete`, `acc memory list|show|status` và các tra cứu workspace đi kèm (`workspaceList`, `workspaceResolve`) dùng cùng route và cùng đường dự phòng. Các lệnh chỉ chạy trực tiếp, giữ kết nối database riêng: `acc init`, `acc doctor`, `acc database *`, ingest và prune (`acc sessions ingest|prune|backfill|import|content`, mà `acc hooks status` và `acc sessions` chạy trước), các lệnh con của `acc memory` ghi dữ liệu hoặc gọi LLM hay mô hình embedding (`add|edit|forget|merge|import|export|search|extract|review|embed|vectors|graph|profile|promote|...`), báo cáo và thay đổi của `acc budget` (cần file repo và một lần sync), `acc install`, `acc hooks install|uninstall|probe`, `acc handoff`, `acc acp` và các lệnh project-only.

Các trang Workspaces đọc `GET /api/v1/workspaces` và `GET /api/v1/workspaces/:id` (404 nếu id không có). Server đếm bằng SQL số file managed, drift và skipped theo workspace, số file theo lần sync và drift theo target, và chỉ gửi các file đang drift, nên không còn đọc cả bảng managed-files vào trang. Trang workspace cũng chỉ gửi cho trình duyệt các trường nó hiển thị. Việc kiểm tra registry, config và đường dẫn vẫn nằm ở tiến trình web.

- **CLI / MCP:** `acc server`
- **Cài đặt:** `--idle-exit <phút>` (mặc định 10, `0` = không tự thoát khi rảnh)
- **Giới hạn:** Mỗi home một server (`server.lock`). Cổng và token ghi ở `<ACC_HOME>/server.json`, chỉ người dùng của bạn đọc được. Log ở `<ACC_HOME>/logs/server.log`. Yêu cầu phải dùng Host localhost:<port> hoặc 127.0.0.1:<port> cùng bearer token, Origin (nếu có) phải khớp, và nội dung trên 1 MiB trả về 413.
## `acc mcp`

Mô tả: Chạy MCP server của ACC qua stdio hoặc liệt kê server MCP trong registry. Xem [MCP](./mcp.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc mcp serve` | Chạy MCP server qua stdio (mặc định khi chỉ gõ `acc mcp`) |
| `acc mcp serve --workspace <id>` | Chạy và gắn với một workspace |
| `acc mcp list` | Liệt kê server MCP trong registry: `<id> <command hoặc url>` |

- **Mở ở đâu:** [MCP](/library/mcp)
- **CLI / MCP:** `acc mcp serve`, `acc mcp list`
- **Cài đặt:** `registry/mcp/servers.yaml`, `ACC_REGISTRY`, `ACC_ROOT`
- **Giới hạn:** Lệnh con khác in `Unknown mcp command` và thoát mã 1. Agent thường chạy lệnh này ngoài repo ACC nên thư mục gốc lấy từ `accPath` trong `machine.yaml`.

## `acc run`

Mô tả: Chạy một prompt qua một agent bằng giao thức ACP, cùng engine với trang Agents của dashboard. Xem [Trang Agents](./agents.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc run kiro "<prompt>" [--workspace <path>]` | Chạy Kiro CLI (`kiro-cli-chat acp`, hoặc `kiro-cli acp`) |
| `acc run cursor "<prompt>" [--workspace <path>]` | Chạy `cursor-agent acp` |
| `acc run claude "<prompt>" [--workspace <path>]` | Chạy Claude Code qua `@agentclientprotocol/claude-agent-acp` |
| `acc run codex "<prompt>" [--workspace <path>]` | Chạy Codex qua `@agentclientprotocol/codex-acp` |

- **Mở ở đâu:** [Agents](/console)
- **CLI / MCP:** `acc run`
- **Cài đặt:** `experimental.acp` (bật bằng `acc experimental acp on` hoặc Settings), `ACC_WEB_URL`, `ACC_HOME`
- **Giới hạn:** Văn bản trợ giúp chính (`CLI_HELP`) chỉ ghi `<kiro|cursor>`, nhưng `RUN_USAGE` và code (`AGENT_IDS` trong `packages/acp/src/registry.ts`) nhận bốn agent: `kiro`, `cursor`, `claude`, `codex`. Agent khác báo `Unknown agent`. `--workspace` là một đường dẫn thư mục, phải nằm trong một git repo (repo chưa đăng ký sẽ được đăng ký). Khi agent xin quyền: có TTY thì hỏi `y` một lần, `a` cả phiên, còn lại từ chối; không có TTY nhưng dashboard đang chạy thì in link duyệt trên dashboard; không có cả hai thì từ chối. Mã thoát: 0 khi lượt chạy kết thúc `end_turn`, 1 khi dừng vì lý do khác, khởi động agent lỗi hoặc lượt lỗi, 2 khi thiếu tham số, `experimental.acp` đang tắt hoặc không chuẩn bị được phiên, 130 khi Ctrl-C.

## `acc experimental`

Mô tả: Bật, tắt hoặc xem tính năng thử nghiệm ACP (chạy agent qua `acc run` và trang Agents). Xem [Trang Agents](./agents.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc experimental acp on` | Bật `experimental.acp` |
| `acc experimental acp off` | Tắt |
| `acc experimental acp status` | In `experimental.acp on` hoặc `off` (mặc định khi không ghi hành động) |

- **Mở ở đâu:** [Display](/settings/display)
- **CLI / MCP:** `acc experimental acp on`, `acc experimental acp off`, `acc experimental acp status`
- **Cài đặt:** khóa `experimental.acp` trong `<ACC_HOME>/machine.yaml`; thiếu file hoặc khóa nghĩa là tắt
- **Giới hạn:** Chỉ có tính năng `acp`. Đối số khác in cách dùng và thoát mã 2.

## `acc db`

Mô tả: Quản lý file SQLite `acc.db`. Xem [Dữ liệu và quyền riêng tư](./privacy.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc db path` | In đường dẫn `acc.db` (mặc định khi chỉ gõ `acc db`) |
| `acc db migrate` | Chạy migration, in `migrated <phiên bản>` |
| `acc db backup` | Sao lưu DB, in `backup <file>` |
| `acc db backup --with-content` | Sao lưu cả nội dung session (mặc định không sao lưu) |
| `acc db reset` | Xóa DB sau khi hỏi xác nhận |
| `acc db reset --yes` | Xóa DB không hỏi |

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc db path`, `acc db migrate`, `acc db backup`, `acc db reset`
- **Cài đặt:** `ACC_HOME`
- **Giới hạn:** `acc db reset` thoát mã 1 và in `database kept` nếu bạn không xác nhận. Lệnh con khác in `Unknown db command` và thoát mã 1.

## `acc rule`

Mô tả: Tạo rule mới, bật/tắt rule toàn cục hoặc theo workspace. Xem [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc rule new <id>` | Tạo rule mới trong registry rồi lint registry |
| `acc rule on <id> [--workspace <id>]` | Bật rule (toàn cục hoặc cho một workspace) |
| `acc rule off <id> [--workspace <id>]` | Tắt rule |
| `acc rule inherit <id> [--workspace <id>]` | Bỏ đặt riêng, kế thừa từ mức cao hơn |
| `acc rule list [--workspace <id>]` | Liệt kê rule và trạng thái công tắc |

Cú pháp gộp: `acc rule on|off|inherit <id> [--workspace <id>]`.

- **Mở ở đâu:** [Rules](/library/rules)
- **CLI / MCP:** `acc rule new`, `acc rule on`, `acc rule off`, `acc rule inherit`, `acc rule list`; MCP có `get_rules`
- **Cài đặt:** công tắc lưu trong `acc.db`; `registry/rules/`
- **Giới hạn:** Công tắc chỉ có hiệu lực sau khi chạy `acc sync <repo>` (lệnh nhắc điều này). Id sai in lỗi kiểm tra và thoát mã 1. `acc rule` không có lệnh con in cách dùng và thoát mã 1.

## `acc skill`

Mô tả: Tạo skill mới, bật/tắt skill toàn cục hoặc theo workspace. Xem [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc skill new <id>` | Tạo skill mới rồi lint registry |
| `acc skill on <id> [--workspace <id>]` | Bật skill |
| `acc skill off <id> [--workspace <id>]` | Tắt skill |
| `acc skill inherit <id> [--workspace <id>]` | Kế thừa |
| `acc skill list [--workspace <id>]` | Liệt kê skill và trạng thái |

Cú pháp gộp: `acc skill on|off|inherit <id> [--workspace <id>]`.

- **Mở ở đâu:** [Skills](/library/skills)
- **CLI / MCP:** `acc skill new`, `acc skill on`, `acc skill off`, `acc skill inherit`, `acc skill list`; MCP có `get_skill`
- **Cài đặt:** công tắc lưu trong `acc.db`; `registry/skills/`
- **Giới hạn:** Giống `acc rule`: cần `acc sync` để áp dụng.

## `acc agent`

Mô tả: Tạo định nghĩa agent mới trong registry. Xem [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc agent new <id>` | Tạo agent mới rồi lint registry |

- **Mở ở đâu:** [Agents](/library/agents)
- **CLI / MCP:** `acc agent new`
- **Cài đặt:** `registry/agents/`
- **Giới hạn:** Chỉ có `new`. Lệnh con khác in `Usage: acc agent new <id>` và thoát mã 1. Nếu lint báo vấn đề, lệnh in từng dòng và thoát mã 1.

## `acc target`

Mô tả: Liệt kê, bật hoặc tắt target (Cursor, Kiro, Claude Code, Codex, `AGENTS.md`) mà `acc sync` ghi file cho. Xem [Cài đặt chung](./settings.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc target list` | Liệt kê target và trạng thái (mặc định khi chỉ gõ `acc target`) |
| `acc target enable <id>` | Bật target |
| `acc target disable <id>` | Tắt target |

- **Mở ở đâu:** [Settings](/settings/system)
- **CLI / MCP:** `acc target list`, `acc target enable`, `acc target disable`
- **Cài đặt:** `acc.config.yaml`
- **Giới hạn:** Lệnh con khác in `Usage: acc target list|enable <id>|disable <id>` và thoát mã 1.

## `acc speckit`

Mô tả: Xem và cài Spec Kit cho repo. Xem [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc speckit status [repo]` | Trạng thái Spec Kit trong registry và trong repo (mặc định thư mục hiện tại) |
| `acc speckit status --all` | Thêm trạng thái của mọi workspace |
| `acc speckit install [repo]` | Cài Spec Kit cho repo |

- **Mở ở đâu:** [Spec Kit](/library/speckit/preset)
- **CLI / MCP:** `acc speckit status`, `acc speckit install`
- **Cài đặt:** tool `speckit` trong `registry/tools/`; mặc định tắt
- **Giới hạn:** Spec Kit cần `uv` do bạn tự cài. Lệnh con khác in `Usage: acc speckit status [repo] [--all] | install [repo]` và thoát mã 1.

## `acc rules`

Mô tả: Quét repo để tạo rule riêng của repo. Rule riêng nằm ở `<ACC_HOME>/project/<workspace-id>/`. Xem [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc rules scan <workspace>` | Quét repo, in các dữ kiện (facts) |
| `acc rules scan <workspace> --json` | In dữ kiện dạng JSON |
| `acc rules brief <workspace>` | In bản brief JSON, giống MCP tool `generate_repo_rules` |
| `acc rules migrate` | Chép `registry/project/` cũ sang `<ACC_HOME>/project/`, không ghi đè file có sẵn |

- **Mở ở đâu:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc rules scan`, `acc rules brief`, `acc rules migrate`; MCP có `generate_repo_rules`
- **Cài đặt:** `ACC_HOME`
- **Giới hạn:** `scan` và `brief` cần id workspace. Thiếu thì in `Usage: acc rules scan <workspace> [--json] | brief <workspace> | migrate` và thoát mã 1. `migrate` giữ nguồn.

## `acc hooks`

Mô tả: Cài, gỡ và xem trạng thái hook ghi lại session của agent. Xem [Session](./sessions.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc hooks install [ws...]` | Cài hook cho workspace nêu tên (mặc định workspace hiện tại) |
| `acc hooks install --all` | Cài cho mọi workspace |
| `acc hooks install --target <t>` | Chọn target: `cursor`, `kiro`, `claude-code`, `codex` (mặc định `cursor` và `kiro`) |
| `acc hooks install --scope workspace\|user` | Cài trong repo hoặc trong thư mục home |
| `acc hooks install --kiro-agent <name>` | Đặt tên agent Kiro CLI để gắn hook |
| `acc hooks install --dry-run` | In kế hoạch, không ghi |
| `acc hooks uninstall [ws...\|--all] [--target <t>]` | Gỡ hook |
| `acc hooks status [--json]` | Trạng thái hook từng workspace |
| `acc hooks probe on` | Bật probe 24 giờ: hook ghi thêm tên khóa của mỗi payload (không ghi giá trị) |
| `acc hooks probe off` | Tắt probe và in các tên khóa đã thu |

- **Mở ở đâu:** [Hooks](/library/hooks)
- **CLI / MCP:** `acc hooks install`, `acc hooks uninstall`, `acc hooks status`, `acc hooks probe`
- **Cài đặt:** `--target`, `--scope`, `--kiro-agent`; `acc hooks probe` không có đối số thì in trạng thái
- **Giới hạn:** `--scope` chỉ nhận `workspace` hoặc `user`. `--kiro-agent` phải là tên thường và không được bắt đầu bằng `kirocrew-`. Target lạ báo lỗi. Sau khi nâng cấp package nên chạy lại `acc hooks install`. Không cho lệnh con thì mặc định là `status`; lệnh con sai in `Usage: acc hooks install|uninstall|status|probe` và thoát mã 1.

## `acc hook`

Mô tả: Điểm vào nội bộ của hook. Agent gọi lệnh này (qua shim) khi có sự kiện; bạn chỉ dùng tay để thử một payload. Xem [Session](./sessions.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc hook <target> <native>` | Đọc payload từ stdin, ghi sự kiện, rồi in phản hồi hook cho agent |

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc hook <target> <native>`
- **Cài đặt:** `acc hooks install` tạo các hook gọi vào lệnh này
- **Giới hạn:** Không bao giờ làm hỏng tiến trình gọi (không đặt mã thoát lỗi). Không phải lệnh để người dùng chạy hằng ngày.

## `acc sessions`

Mô tả: Xem, nhập và dọn session của agent. Xem [Session](./sessions.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc sessions` | Liệt kê session |
| `acc sessions --ws <id>` | Lọc theo workspace |
| `acc sessions --target <t>` | Lọc theo target |
| `acc sessions --since <khoảng>` | Lọc theo thời gian: `7d`, `12h`, `2w`, `30m` hoặc ngày ISO |
| `acc sessions --status <s>` | Lọc theo trạng thái |
| `acc sessions --no-rules` | Chỉ session chưa gọi rule của ACC |
| `acc sessions --locked` | Chỉ session có file khóa |
| `acc sessions --subagents` | Liệt kê cả các lượt chạy sub-agent đã nhập (mặc định ẩn). Có cột TOKENS: tổng vào, ra, cache; `-` khi nguồn không ghi |
| `acc sessions --limit <n>` | Giới hạn số dòng |
| `acc sessions --json` | Xuất JSON |
| `acc sessions show <id> [--json]` | Chi tiết một session, kể cả lời gọi MCP, token và các lượt sub-agent (hoặc phiên cha nếu là sub-agent) |
| `acc sessions ingest` | Đưa dữ liệu hook đã spool vào DB, in kết quả |
| `acc sessions prune` | Dọn session cũ theo chính sách giữ dữ liệu |
| `acc sessions prune --all --yes` | Xóa mọi session, sự kiện, lời gọi MCP và nội dung đã lưu |
| `acc sessions import` | Nhập lịch sử chat mà các agent tự lưu |
| `acc sessions backfill-files` | Điền lại **Files touched** của session cũ từ event đã ghi và từ git |

Cờ của `acc sessions backfill-files`:

| Cờ | Ý nghĩa |
| --- | --- |
| `--session <id>` | Chỉ một session |
| `--since <date\|30d>` | Chỉ session bắt đầu từ mốc này |
| `--dry-run` | Chỉ đếm, không ghi |

Lệnh chỉ thêm hoặc làm mới dòng, không xoá. Dòng đã có số lần sửa (`edits` > 0) không bị đụng, nên chạy lại không đổi gì và không có đường dẫn nào bị lặp. Nguồn: event `file.edit` đã ghi của session, rồi git (commit và thay đổi chưa commit trong cửa sổ thời gian của session, ở repo và các worktree), lưu với `edits = 0` và hiện là "từ git". Session có thư mục repo đã mất thì bỏ qua bước git. Dòng cuối in số session đã xét, số đã đổi và số file từ event, từ git.

Cờ của `acc sessions import`:

| Cú pháp | Chức năng |
| --- | --- |
| `acc sessions import --from cursor\|cursor-cli\|kiro\|kiro-ide\|claude\|codex\|all` | Chọn nguồn |
| `acc sessions import --since <date\|30d>` | Chỉ nhập từ mốc này |
| `acc sessions import --dry-run` | Chỉ báo cáo, không ghi |
| `acc sessions import --with-thinking` | Nhập cả suy nghĩ (Claude `thinking`, tóm tắt reasoning của Codex) thành nội dung `thought` thu gọn. Mặc định tắt; tăng dung lượng; không dùng để rút memory |
| `acc sessions import --json` | Xuất JSON |
| `acc sessions import --extract` | Sau khi nhập, rút memory từ session |
| `acc sessions import --extract --no-llm` | Rút memory không dùng LLM |
| `acc sessions import --extract --llm-cap kiro=10,cursor=5` | Giới hạn số lần gọi LLM mỗi công cụ |

- **Mở ở đâu:** [Sessions](/sessions)
- **CLI / MCP:** `acc sessions`, `acc sessions show`, `acc sessions ingest`, `acc sessions prune`, `acc sessions import`, `acc sessions backfill-files`
- **Cài đặt:** `acc content on|off` quyết định có lưu nội dung hay không; xem `acc content`
- **Giới hạn:** `acc sessions prune --all` yêu cầu `--yes`, nếu không in cảnh báo và thoát mã 1. `import` chỉ đọc dữ liệu của agent (file SQLite được sao ra trước), nhập lần hai không thêm gì, session nhập có đánh dấu `imported`. Nguồn không nhận ra báo lỗi kèm `IMPORT_USAGE` và thoát mã 1. `--since` sai định dạng báo lỗi.

## `acc workflow`

Mô tả: Cho biết từng workspace đang ở bước nào của luồng làm việc (Spec Kit và các artifact liên quan). Xem [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc workflow status [workspace]` | Bảng trạng thái luồng (mặc định khi chỉ gõ `acc workflow`) |
| `acc workflow status [workspace] --json` | Xuất JSON |

- **Mở ở đâu:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc workflow status`; MCP có `get_workflow`
- **Cài đặt:** Không có
- **Giới hạn:** Lệnh con khác `status` báo lỗi `Usage: acc workflow status [workspace] [--json]`.

## `acc handoff`

Mô tả: Xem và quản lý handoff, bản bàn giao giữa các session và công cụ. Xem [Handoff](./handoff.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc handoff show` | In handoff của nhánh hiện tại (mặc định khi chỉ gõ `acc handoff`) |
| `acc handoff copy` | Chép prompt tiếp tục (resume prompt) vào clipboard |
| `acc handoff list` | Liệt kê handoff (thêm `--json` để xuất JSON) |
| `acc handoff write [--summarize [--tool kiro\|cursor]]` | Tính lại handoff của luồng này; `--summarize` nhờ LLM viết phần tường thuật |
| `acc handoff summarizer kiro\|cursor\|off\|inherit [--workspace <id> \| --all]` | Chọn tool cho `--summarize` (mặc định kiro) |
| `acc handoff clear` | Xóa handoff của workspace (hoặc của `--branch`) |
| `acc handoff status` | Công tắc handoff và inject từng workspace, trạng thái ingest agent |
| `acc handoff tick` | Điểm vào định kỳ: nạp dữ liệu hook rồi xét lại mọi luồng |
| `acc handoff on [--workspace <id> \| --all]` | Bật handoff |
| `acc handoff off [--workspace <id> \| --all]` | Tắt handoff (handoff đã lưu bị xóa) |
| `acc handoff inject on [--workspace <id> \| --all]` | Bật nạp handoff vào đầu session |
| `acc handoff inject off [--workspace <id> \| --all]` | Tắt nạp |
| `acc handoff agent on` | Cài LaunchAgent ingest (macOS) |
| `acc handoff agent off` | Gỡ LaunchAgent |
| `acc handoff agent status` | Xem trạng thái LaunchAgent (cũng là mặc định của `acc handoff agent`) |

Cờ chung: `--workspace <id>`, `--branch <name>`.

- **Mở ở đâu:** trang repo [Workspaces](/workspaces)
- **CLI / MCP:** `acc handoff show`, `acc handoff copy`, `acc handoff list`, `acc handoff write`, `acc handoff summarizer`, `acc handoff clear`, `acc handoff status`, `acc handoff tick`, `acc handoff on`, `acc handoff off`, `acc handoff inject`, `acc handoff agent`; MCP có `resume_context` và `save_handoff`
- **Cài đặt:** `defaults.inject` trong `acc.config.yaml` (mặc định `off`); công tắc theo workspace thắng giá trị mặc định
- **Giới hạn:** `on`, `off` và `inject` cũng nhận giá trị `inherit` trong code. LaunchAgent chỉ có trên macOS; nơi khác lệnh báo không hỗ trợ. Lệnh sai in `HANDOFF_USAGE` và thoát mã 1; lỗi khác in thông báo ra stderr và thoát mã 1.

## `acc memory`

Mô tả: Quản lý memory theo repo hoặc toàn cục, lưu trong `acc.db`. Xem [Memory](./memory.md). `acc memory help` in toàn bộ cách dùng.

Xem và tìm:

| Cú pháp | Chức năng |
| --- | --- |
| `acc memory list [--repo <id>] [--scope global\|repo] [--type t] [--status s\|all] [--pinned] [--limit n] [--json]` | Liệt kê memory |
| `acc memory search <query> [--repo <id>] [--all] [--type t] [--limit n] [--include-pending] [--json]` | Tìm theo từ và theo nghĩa; mặc định chỉ memory đã xác nhận |
| `acc memory show <id> [--json]` | Chi tiết một memory |
| `acc memory versions <id>` | Lịch sử phiên bản |
| `acc memory status` | Số lượng theo trạng thái và công tắc từng repo |
| `acc memory doctor [--json]` | Số liệu, hàng đợi, số lần gọi LLM hôm nay, lần chạy gần nhất |

Tạo và sửa:

| Cú pháp | Chức năng |
| --- | --- |
| `acc memory add "<text>" [--type decision\|fix\|convention\|lesson\|fact] [--scope global\|repo] [--repo <id>] [--pending]` | Thêm memory |
| `acc memory edit <id> [--text "<text>"] [--type t] [--scope s] [--repo <id>]` | Sửa memory |
| `acc memory approve <id>` | Xác nhận |
| `acc memory reject <id>` | Từ chối |
| `acc memory archive <id>` | Lưu trữ |
| `acc memory restore <id>` | Khôi phục |
| `acc memory forget <id>` | Quên, giữ 30 ngày; thêm `--now` để xóa hẳn |
| `acc memory pin <id>` | Ghim |
| `acc memory unpin <id>` | Bỏ ghim |
| `acc memory merge <keep-id> <fold-id> [--text "<text>"]` | Gộp hai memory |
| `acc memory restore-version <id> <version>` | Quay về văn bản của một phiên bản |
| `acc memory purge` | Xóa hẳn dữ liệu memory |
| `acc memory sources backfill [--dry-run]` | Gán phiên cho nguồn memory do agent lưu, ghép với lệnh `memory_save` đã ghi ra chúng |

Nhập, xuất:

| Cú pháp | Chức năng |
| --- | --- |
| `acc memory import <file> [--format markdown\|acc-json\|agentmemory] [--scope s] [--type t] [--repo <id>] [--yes]` | Nhập từ file; chỉ xem trước cho tới khi thêm `--yes` |
| `acc memory import --from-repo [<id>] [--yes]` | Nhập từ `AGENTS.md`, rule và steering của repo |
| `acc memory export [--repo <id>] [--format json\|md] [--all] [--output <file>]` | Xuất ra stdout hoặc file |

Công tắc và nạp vào session:

| Cú pháp | Chức năng |
| --- | --- |
| `acc memory on [--repo <id> \| --all]` | Bật memory |
| `acc memory off [--repo <id> \| --all]` | Tắt memory |
| `acc memory inject on [--repo <id> \| --all]` | Bật nạp memory vào đầu session |
| `acc memory inject off [--repo <id> \| --all]` | Tắt nạp |
| `acc memory inject show [--repo <id> \| --all] [--branch <name>]` | Xem khối sẽ được in lúc bắt đầu session, kèm kích thước |
| `acc memory confirmed-only on\|off [--repo <id> \| --all]` | Chỉ dùng memory đã xác nhận (mặc định bật) |
| `acc memory llm kiro\|cursor\|off [--repo <id> \| --all]` | Chọn công cụ LLM cho repo (giá trị `auto` cũng hợp lệ) |
| `acc memory profile show [--repo <id>]` | Xem hồ sơ repo |
| `acc memory profile set "<text>" [--repo <id>]` | Đặt hồ sơ repo |
| `acc memory profile clear [--repo <id>]` | Xóa hồ sơ repo |

Rút, review và dọn:

| Cú pháp | Chức năng |
| --- | --- |
| `acc memory extract [--session <id>] [--no-llm] [--llm-cap kiro=n,cursor=n]` | Rút memory từ các session đến hạn |
| `acc memory extract --backfill [--days 30] [--no-llm] [--llm-cap cursor=5]` | Rút từ session của những ngày gần đây, mới nhất trước |
| `acc memory runs [--limit n] [--json]` | Nhật ký các lần rút |
| `acc memory maintain` | Làm mờ, đánh dấu cũ, dọn |
| `acc memory review [--repo <id>] [--dry-run] [--again] [--tool kiro\|cursor] [--json]` | LLM gắn nhãn memory chờ duyệt (giữ, gộp, viết lại, bỏ); không đổi trạng thái |
| `acc memory review --auto` | Một lượt tự động ngay (chỉ repo bật auto-review) |
| `acc memory review apply <id>` | Áp dụng bản viết lại hoặc gộp mà LLM đề xuất |
| `acc memory auto-review off\|tag\|apply\|inherit [--repo <id> \| --all] [--limit n]` | Review nền; `tag` chỉ gắn nhãn, `apply` còn tự duyệt, lưu trữ, viết lại, gộp |
| `acc memory pairs prune [--kind review\|replace\|contradiction] [--dry-run]` | Đóng các cặp còn mở mà một memory không còn sống |
| `acc memory sources backfill [--dry-run]` | Gán phiên cho nguồn memory do agent lưu, ghép với lệnh `memory_save` đã ghi ra chúng |
| `acc memory embed [--limit n]` | Tính vector cho tìm kiếm lai |
| `acc memory vectors on\|off\|status` | Bật, tắt hoặc xem vector (mô hình tải lần đầu chạy) |

Đồ thị, đề xuất và memory chưa gán:

| Cú pháp | Chức năng |
| --- | --- |
| `acc memory graph scan [--repo <id>]` | Quét đồ thị memory |
| `acc memory graph show [--repo <id>]` | Xem đồ thị |
| `acc memory promote [--repo <id>]` | Gợi ý memory xuất hiện ở từ 3 session trở lên có thể thành rule hoặc skill |
| `acc memory promote <id> --rule\|--skill [--id <draft-id>]` | Ghi bản nháp đang tắt vào `registry/` và liên kết với memory |
| `acc memory promote <id> --dismiss` | Ngừng gợi ý |
| `acc memory unassigned [--json]` | Thư mục của session đã nhập mà không thuộc repo nào đã đăng ký |
| `acc memory unassigned register <folder>` | Đăng ký repo đó và gán session cho nó |

Dạng gộp trong help: `acc memory approve|reject|archive|restore|forget <id>`, `acc memory pin|unpin <id>`, `acc memory on|off`.

- **Mở ở đâu:** [Memory](/memory)
- **CLI / MCP:** mọi lệnh ở các bảng trên; MCP có `memory_search`, `memory_save`, `memory_forget`
- **Cài đặt:** công tắc theo repo (`acc memory on`, `acc memory inject on`, `acc memory confirmed-only`, `acc memory llm`, `acc memory auto-review`); `defaults.inject` trong `acc.config.yaml`. Khối nạp vào session giới hạn 4096 byte (`INJECT_BYTES`).
- **Giới hạn:** `acc memory import` không ghi gì tới khi có `--yes`. Lệnh thiếu đối số in `MEMORY_USAGE` và thoát mã 1. `--format` của `export` chỉ nhận `json`, `md` hoặc `markdown`. `acc memory review` chạy qua một CLI agent bạn đã có (Kiro hoặc Cursor).

## `acc telemetry`

Mô tả: Bật, tắt hoặc xem công tắc telemetry cục bộ. Hook và máy chủ MCP chỉ ghi khi công tắc bật. Xem [Dữ liệu và quyền riêng tư](./privacy.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc telemetry on` | Bật |
| `acc telemetry off` | Tắt |
| `acc telemetry status` | In `telemetry on` hoặc `telemetry off` |
| `acc telemetry` | Như `status` |

- **Mở ở đâu:** [Privacy](/settings/privacy)
- **CLI / MCP:** `acc telemetry on`, `acc telemetry off`, `acc telemetry status`
- **Cài đặt:** Cờ là file `<ACC_HOME>/telemetry.on`; công tắc **Telemetry** ở Privacy ghi cùng file này. Mặc định tắt cho đến khi `acc hooks install` hoặc `acc telemetry on` bật nó
- **Giới hạn:** Đối số khác `on`, `off` và `status` báo lỗi.

## `acc content`

Mô tả: Công tắc lưu nội dung chat (prompt, trả lời, đầu ra tool, diff) theo workspace. Nội dung nằm trên máy bạn. Xem [Dữ liệu và quyền riêng tư](./privacy.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc content on [--workspace <id>]` | Bật lưu nội dung |
| `acc content off [--workspace <id>]` | Tắt: chỉ lưu metadata từ giờ |
| `acc content status [--json]` | Trạng thái từng workspace (mặc định khi chỉ gõ `acc content`) |
| `acc content purge [--workspace <id>] [--before <date>] --yes` | Xóa nội dung đã lưu, giữ metadata |

- **Mở ở đâu:** [Privacy](/settings/privacy)
- **CLI / MCP:** `acc content on`, `acc content off`, `acc content status`, `acc content purge`
- **Cài đặt:** công tắc theo workspace
- **Giới hạn:** `on` và `off` cần `--workspace <id>` hoặc một workspace nhận ra được từ thư mục hiện tại, nếu không báo `Pass --workspace <id>`. `purge` không có `--yes` thì chỉ in cảnh báo và thoát mã 1. Chat chạy qua chính ACC (`acc run`, trang Agents) luôn được lưu, kể cả khi công tắc tắt.

## `acc release`

Mô tả: Nâng phiên bản bộ rule (`rules@x.y.z`) và gắn tag. Dành cho người bảo trì registry. Xem [Cài đặt](./install.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc release patch` | Tăng bản vá |
| `acc release minor` | Tăng bản phụ |
| `acc release major` | Tăng bản chính |

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc release patch`, `acc release minor`, `acc release major`
- **Cài đặt:** Không có
- **Giới hạn:** Từ chối chạy trên registry nằm trong package đã cài. Giá trị khác `patch`, `minor`, `major` in `Usage: acc release patch|minor|major` và thoát mã 1. Lệnh này khác với `pnpm release:package`, vốn chỉ nâng phiên bản package.

## Mã thoát và quy ước đầu ra

Mô tả: Cách các lệnh báo kết quả cho script. Dùng chung cho mọi nhóm lệnh ở trên.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `--json`, `--yes`, `--dry-run`, `--quiet`
- **Cài đặt:** Không có biến môi trường riêng cho các cờ này
- **Giới hạn:** Xem các mục dưới.

### Mã thoát

| Mã | Ý nghĩa |
| --- | --- |
| 0 | Thành công. `acc doctor` luôn trả 0 |
| 1 | Lệnh không tồn tại, thiếu hoặc sai đối số, lint có lỗi, người dùng không xác nhận (`acc db reset`, `acc content purge`, `acc sessions prune --all`), lỗi của `acc memory`, `acc handoff`, `acc archify` |
| 2 | Chỉ với `acc run` và `acc experimental`: thiếu tham số, `experimental.acp` đang tắt, hoặc không chuẩn bị được phiên |
| 130 | `acc run` bị ngắt bằng Ctrl-C |

### Cờ chung

| Cờ | Ý nghĩa | Áp dụng cho |
| --- | --- | --- |
| `--json` | Xuất JSON thay cho văn bản | `acc sessions`, `acc sessions show`, `acc sessions import`, `acc hooks status`, `acc content status`, `acc rules scan`, `acc workflow status`, `acc handoff list`, nhiều lệnh `acc memory` |
| `--yes` | Xác nhận thao tác phá hủy mà không hỏi | `acc workspace delete`, `acc tools disable`, `acc db reset`, `acc sessions prune --all`, `acc content purge`, `acc memory import` |
| `--dry-run` | Chỉ in kết quả, không ghi | `acc sync`, `acc sync --user`, `acc init`, `acc hooks install`, `acc sessions import`, `acc memory review`, `acc memory pairs prune` |
| `--quiet` | Không in gì | `acc sync` (lỗi cũng bị nuốt), `acc sync --user` |

Thông báo lỗi và cách dùng đi ra stderr; kết quả đi ra stdout.
