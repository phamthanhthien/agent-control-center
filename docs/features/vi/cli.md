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
| `acc init` trong terminal | Hiện menu checkbox gồm Cursor IDE, Cursor CLI, Kiro IDE, Kiro CLI, Claude Code, Codex và Hermes. Công cụ tìm thấy được tick sẵn và ghi `(detected)`, còn lại ghi `(not installed)`. Phím mũi tên hoặc `j`/`k` để di chuyển, space để bật/tắt, `a` để bật/tắt tất cả, Enter để xác nhận, Esc hoặc Ctrl+C để huỷ và không ghi gì. Sau đó in tóm tắt những gì sẽ được ghi |
| `acc init --no-menu` | Bỏ qua menu và dùng kết quả dò tìm. Menu cũng bị bỏ qua khi có `--target`, `--yes`, `--json`, biến `CI`, hoặc khi stdin hay stdout không phải terminal |
| `acc init --target cursor,kiro` | Cài đặt đúng các công cụ này, đã cài hay chưa. Không có cờ này thì chỉ cài các công cụ tìm thấy trên máy, còn lại in `skip <tool> (not installed)` |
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

## `acc home`

Mô tả: Đăng ký, liệt kê, kéo cập nhật và bỏ các home repo: thư mục hoặc kho git có `acc.home.yaml`, chứa rule, skill, prompt và role preset dùng chung cho một nhóm repo. Xem [Home repo](./workspaces.md#home-repo).

| Cú pháp | Tác dụng |
| --- | --- |
| `acc home add <path\|git-url> [--ref <branch\|tag>] [--yes]` | Thư mục: kiểm tra, cho xem nó chứa gì và các rule áp dụng ở mọi prompt, hỏi xác nhận rồi thêm vào `homes:` của `machine.yaml`. URL git: clone (`--depth 1`, tại `--ref` hoặc nhánh mặc định) vào `<ACC_HOME>/home/<id>/`, cho xem bản xem trước tương tự kèm commit, hỏi xác nhận rồi thêm với `url`, `ref` và `sha`. Không có terminal và không có `--yes` thì không thêm gì và xoá bản clone |
| `acc home list [--json]` | Liệt kê các home cùng thư mục, remote, ref và commit, số lượng mục và việc thư mục còn hay mất |
| `acc home pull [<id>] [--yes]` | Fetch một home đã clone (mọi home đã clone nếu bỏ `<id>`), cho xem các commit mới và file thay đổi, hỏi xác nhận rồi fast-forward và ghi `sha` mới. Bản clone được để nguyên khi nó có sửa đổi cục bộ, khi lịch sử trên remote bị viết lại, hoặc khi commit mới có `registry/hooks`, `registry/mcp` hay `registry/tools`, hoặc có `acc.home.yaml` hỏng hay đổi id. Không có terminal và không có `--yes` thì chỉ cho xem bản xem trước |
| `acc home remove <id> [--delete] [--yes]` | Bỏ home khỏi danh sách. Không bao giờ xoá thư mục cục bộ. `--delete` xoá thêm bản clone mà `acc home add` đã tạo trong `<ACC_HOME>/home/`, sau khi hỏi xác nhận |
| `acc home status [<workspace>] [--all] [--json]` | Cho xem manifest home mà workspace đã khớp (mặc định: repo bạn đang đứng; thư mục chưa đăng ký được hiển thị như khi nó khớp) và chỗ máy này khác manifest. `--all` in một dòng cho mỗi workspace đã đăng ký |
| `acc home attach <workspace> <home> [--manifest <id>]` | Dùng home này cho workspace dù home khác cũng khớp. Manifest là cái khớp với repo, hoặc cái chỉ định bằng `--manifest`. Giữ nguyên cho đến khi `acc home detach` |
| `acc home detach <workspace>` | Bỏ kết quả ghép đã ghi. Repo vẫn khớp theo remote hoặc thư mục thì lần `acc sync` sau ghi lại |
| `acc home reset <workspace>` | Ghi lại profile, lựa chọn tool và công tắc của manifest vào máy này. Chạy `acc sync` sau đó |
| `acc home init <dir> [--id <id>]` | Ghi một home khởi đầu: `acc.home.yaml` và một manifest cho mỗi workspace đã đăng ký (git remote, tên thư mục, profile, tool đang bật). Không bao giờ ghi đè file |
| `acc home memory propose [<id>] [--workspace <ws>] [--global]` | Ghi các memory `active` của bạn thuộc những repo khớp một manifest của home, mà home chưa có, vào `memory/<id manifest>.jsonl` trong thư mục checkout (`--workspace` giới hạn ở một workspace, `--global` thêm memory global vào `memory/global.jsonl`), rồi in `git diff --stat` nếu home là repo git. Cần `memory.publish: confirmed` trong `acc.home.yaml`. Bạn tự xem lại, commit và mở pull request |
| `acc home memory import [<id>]` | Đọc lại các file memory của home (mọi home nếu bỏ `<id>`): thêm dòng mới thành memory `active` với nguồn `home` và quên các memory mà dòng của chúng đã mất. `acc home add` và `acc home pull` tự chạy nó; dùng lệnh này sau khi bạn sửa thư mục cục bộ, hoặc sau khi `acc sync` đăng ký một repo đang chờ |

- **Mở ở đâu:** Chưa có trang web.
- **CLI / MCP:** `acc home add`, `acc home list`, `acc home pull`, `acc home remove`, `acc home status`, `acc home attach`, `acc home detach`, `acc home reset`, `acc home init`, `acc home memory`
- **Cài đặt:** Không có
- **Giới hạn:** Cần chạy `acc init` trước. `--ref` chỉ dùng cho URL git. ACC chỉ chạy `git` trong `add` và `pull` (`clone`, `fetch`, `log`, `diff --stat`, `merge --ff-only`); nó không bao giờ commit hay push, còn `acc sync` và MCP server đọc thẳng thư mục checkout mà không gọi git nên chạy được khi offline. Git không bao giờ hỏi mật khẩu: dùng SSH key hoặc git credential helper, và URL có sẵn mật khẩu hay token bị từ chối. Thư mục phải có `acc.home.yaml` hợp lệ, không có `registry/hooks`, `registry/mcp` hay `registry/tools`, rule của nó không được thay rule bị khoá, và các manifest phải đọc được. Id, URL hoặc thư mục trùng bị từ chối; remote mà home khác cũng nhận chỉ là cảnh báo. `attach`, `detach` và `reset` cần workspace đã đăng ký (chạy `acc sync <repo>` trước), và `reset` cần một home đang khớp. `acc home init` từ chối thư mục đã có `acc.home.yaml`. `acc home pull` một thư mục cục bộ là lỗi, còn khi bỏ id thì các thư mục cục bộ được bỏ qua. `acc home add` và `acc home pull` cũng đọc `memory/*.jsonl` của home và thêm các dòng đó thành memory (xem [Memory](./memory.md)); `acc home memory propose` chỉ chạy `git diff --stat` trên thư mục checkout và không gì khác, còn ACC không bao giờ commit hay push nó.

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

- **Mở ở đâu:** [Workspaces](/workspaces) → tab **Context budget**; [Insights › Budget](/insights/budget) cho giới hạn; [Settings › Budget](/settings/budget) để sửa các ngưỡng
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
- **CLI / MCP:** `acc tools list`, `acc tools install`, `acc tools enable`, `acc tools disable`, `acc tools help`; MCP có `find_mcp` và `call_tool` (và tên cũ `acc_search_tool`, `acc_call_tool`) cho tool `gateway: true`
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
| `acc doctor` | In từng dòng kiểm tra, dòng `warn ...` là cảnh báo. File tạm mà một lần ghi bị ngắt để lại cạnh file cấu hình (cũ hơn một phút) được liệt kê. Rule bị sửa từ 3 lần trở lên trong 30 ngày qua mà chưa có lần `acc rules audit` nào xem lại sau đó thì có một dòng: `warn rule line-endings was corrected 3 times: acc rules audit <workspace>` |
| `acc doctor --fix` | Như trên, và xóa các file tạm đó |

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
- **Giới hạn:** Chỉ nghe ở `127.0.0.1`. Cổng phải là số nguyên từ 1 đến 65535. Lệnh phục vụ bản build của SPA Vite (`apps/dashboard`) từ thư mục `dashboard/` của package npm và tự khởi động server cục bộ nếu chưa chạy; trong bản clone chạy `pnpm --filter @acc/dashboard build` trước. Tùy chọn lạ báo lỗi `Unknown option for acc dashboard`.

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

Chỉ mục tệp: khi chạy, server lập chỉ mục thư mục spool và registry (đường dẫn, thời gian sửa và kích thước; không bao giờ đọc nội dung tệp). Server theo dõi cả hai thư mục, gộp các sự kiện dồn dập trong 200 ms, chỉ kiểm tra các đường dẫn đã đổi, và quét lại toàn bộ mỗi 60 giây cũng như sau mỗi lỗi theo dõi, tràn sự kiện hoặc thư mục mới. Lần quét lỗi giữ bản chụp tốt gần nhất và thử lại với độ trễ tăng dần. Ở chế độ ingest server, tệp spool thay đổi sẽ chạy ngay một lượt spool. `GET /api/v1/health` trả về `index` (`indexing`, `ready`, `stale` hoặc `error`, bộ đếm thay đổi, số mục và trạng thái từng thư mục gốc, hoặc `null` khi không có chỉ mục).

Cache đọc: server giữ kết quả đọc (tổng quan, phiên, workspace, thư viện, bộ nhớ, insights và các lệnh đọc `/api/v1` khác) trong cache khóa theo thế hệ: `PRAGMA data_version` của cơ sở dữ liệu (đổi khi bất kỳ kết nối nào khác commit, gồm cả ingest của server và các bên ghi trực tiếp như CLI) cộng với bộ đếm thay đổi của chỉ mục tệp. Mọi thay đổi xóa toàn bộ mục. Mỗi mục cũng hết hạn sau 10 giây, và các lần đọc giống nhau đồng thời dùng chung một lần nạp. Kết quả lỗi hoặc không khả dụng (`null`) không bao giờ được cache; stamp phiên, báo cáo sức khỏe và bản xuất bộ nhớ luôn đọc trực tiếp. Cache thuộc về một home và không bao giờ dùng chung. Khi có cache, các lệnh đọc mở cơ sở dữ liệu ở chế độ chỉ đọc và không migrate. `GET /api/v1/health` trả về `cache` (số lần trúng, trượt, nạp gộp, vô hiệu hóa, hết hạn, loại bỏ, lỗi, số mục và thế hệ hiện tại).

Luồng live: GET /api/v1/live/stream phục vụ danh sách session và một session (`?session=<id>`, nối lại từ `Last-Event-ID` hoặc `?since=<id>`) dưới dạng Server-Sent Events từ một hub chung, kiểm tra database mỗi nhịp khi có client kết nối. Id sự kiện có dạng `<epoch>:<seq>` (epoch mới mỗi lần server khởi động); client nối lại bằng id của epoch khác nhận một frame `resync`. Một luồng đang mở được tính là hoạt động nên server không thoát vì idle.

Cùng cờ này chuyển danh sách Sessions và bộ thăm dò live sang `GET /api/v1/sessions` (trang 50 dòng, lọc bằng SQL, KPI, facet), `GET /api/v1/sessions/:id` (một phiên: dòng, số token, stamp) và `GET /api/v1/sessions/stamp`. Sức khỏe hook vẫn đọc từ tiến trình web, còn chi tiết phiên kèm sự kiện vẫn đọc trực tiếp cho đến slice sau.

Luồng live của phiên đọc các dòng timeline mới từ `GET /api/v1/sessions/:id/events?after=<seq>&limit=<n>` (tối đa 1000 dòng mỗi trang; kết quả gồm `rows`, `last` và `more`). Các bảng của Console đọc trạng thái git và trình quản lý run của tiến trình server qua `/api/v1/acp/sessions/:id/changes`, `/runs`, `/children`, `/side` và `/worktree` (và `/api/v1/acp/side/:id`). Chúng trả 503 cho đến khi server chạy cùng dịch vụ ACP, và mọi lệnh ghi kiểm tra cùng token, Host và Origin như các route `/acp` khác.

Danh sách công tắc Library (rules, skills và dữ liệu sau trang Overview và trang repo) lấy từ GET /api/v1/library/switches?offset=<n>&limit=<n> (skills được phân trang, tối đa 500 mỗi trang; rules, lịch sử và trạng thái Spec Kit luôn đầy đủ). Dữ liệu gọn hơn ở cả hai chế độ: bảng kết quả 3x3 chỉ gửi một lần cho mỗi loại artifact thay vì mỗi dòng, kết quả theo repo được tra từ bảng đó, và cách mỗi tool nhận Spec Kit chỉ gửi một lần cho mỗi repo. Nội dung skill không nằm trong danh sách này; trang chi tiết đọc theo yêu cầu.

Trang Prompts, Agents và Tools của Library lấy từ GET /api/v1/library/prompts và GET /api/v1/library/agents và GET /api/v1/library/tools (nội dung, tên placeholder và các target đang bật theo thứ tự hiển thị, trạng thái tool và công tắc theo workspace). Chi tiết rule và chi tiết skill tạm thời vẫn chạy trong tiến trình web; nội dung skill vốn đã được trang chi tiết đọc theo yêu cầu. Các trang Memory (danh sách theo bộ lọc trên URL, 50 mục mỗi trang, chi tiết memory, tab Memory của repo, cài đặt Memory, danh sách Memory đã nạp của một session) và file export lấy từ GET /api/v1/memory/list, /memory/items/:id, /memory/repos/:id, /memory/settings, /memory/sessions/:id/recalls và /memory/export; phần dựng dữ liệu dùng chung trong @acc/db nên hai đường trả cùng một kết quả. Thao tác ghi Memory vẫn chạy trong tiến trình web. Trang Insights và file CSV của nó lấy từ GET /api/v1/insights?from=&to= (một khoảng ngày theo giờ local), còn cài đặt Budget và xu hướng Budget của workspace lấy từ GET /api/v1/budget/thresholds và /budget/trend/:id; phần dựng xu hướng dùng chung trong @acc/db. Trang cài đặt hệ thống, dò công cụ ở onboarding và chính báo cáo budget vẫn chạy trong tiến trình web (cần host của request, version gói web và sync plan). Settings > AI tools lấy từ GET /api/v1/integrations/targets, Library > MCP và Hooks lấy từ /integrations/mcp, trang preset Spec Kit lấy từ /speckit và các extension lấy từ /speckit/extensions; phần dựng dữ liệu dùng chung trong @acc/cli. Trang Threads lấy từ GET /api/v1/threads, thẻ Handoff của workspace và của session lấy từ /handoffs/repos/:id và /handoffs/repos/:id/sessions/:session, còn công tắc handoff trong Settings lấy từ /handoffs/switches; phần dựng dữ liệu dùng chung trong @acc/db. Tiến trình web vẫn đưa spool vào database trước khi đọc handoff, giống chế độ direct. Agent console vẫn chạy trong tiến trình web.

Dashboard Vite (apps/dashboard) còn đọc một rule từ GET /api/v1/library/rules/:id (thiết lập, frontmatter và nội dung gốc, các target đang bật mà rule được render cho) và một skill từ GET /api/v1/library/skills/:id (nội dung và danh sách file, đọc khi mở trang hoặc phần xem trước). Nó ghi công tắc rule và skill bằng POST /api/v1/library/switches, một mảng JSON tối đa 500 thay đổi `{ kind, id, workspaceId, state }`. Server kiểm tra cả lô, ghi trong một transaction rồi đồng bộ các workspace bị ảnh hưởng, giống action của web; lô bị từ chối trả 422 kèm `errors` và không đổi gì. Proxy dev của dashboard chỉ chuyển tiếp POST này và `POST /api/v1/ingest/once`.

Ghi từ dashboard: dashboard Vite gửi các thay đổi Memory, Workspaces và Settings tới server, cùng kiểm tra bearer token, Host và Origin như mọi route. Settings: PUT và DELETE /api/v1/budget/thresholds (bốn giới hạn, số nguyên 0 đến 10000000) và POST /api/v1/settings (công tắc handoff `{op: "handoff-switch", workspaceId, key, value}` với `inherit` chỉ dùng cho `*`, hoặc công cụ tóm tắt `{op: "handoff-summarizer", value}`). Memory: PUT /api/v1/memory/switch và /memory/setting, POST /api/v1/memory/bulk (1 đến 200 id), /memory/item (add, edit, merge, restore-version, resolve-conflict, profile), /memory/maintenance (purge, scan-graph, dismiss-promotion, apply-review), /memory/import (`mode` là preview hoặc commit; file phải vừa giới hạn body 1 MiB), /memory/promote, /memory/unassigned và /memory/review (một lần gọi LLM). Workspaces: PUT /api/v1/workspaces/enabled, POST /api/v1/workspaces/sync (`restore` cho file bị drift), /workspaces/delete, /workspaces/tools, /workspaces/project-only và /preview của nó, /workspaces/add và /workspaces/merge, cùng các lệnh đọc cho hộp thoại: GET /api/v1/workspaces/add/options, /workspaces/add/browse?path=&hidden=1, /workspaces/:id/tools, /workspaces/:id/project-only, /workspaces/:id/merge/targets và /workspaces/:id/merge/plan?to=. Khi bị từ chối, server trả 200 với `{status: "failed", message}`; body sai trả 400; server chạy không có write services trả 503. Proxy của dashboard (Vite và `acc dashboard`) chỉ chuyển tiếp các lệnh ghi này với đúng method của chúng; route MCP và CLI vẫn đóng với trình duyệt. Lệnh ghi chạy sync, cài tool hoặc gọi LLM có timeout 10 phút. Thay đổi memory ghi lại khối session-start ngay, còn công tắc handoff chạy một lượt spool có khóa.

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

## `acc config`

Liệt kê, so sánh hoặc khôi phục các bản sao trước đó của file cấu hình. Lệnh restore sao lưu file hiện tại trước nếu có.

- **Mở ở đâu:** Trong terminal
- **CLI / MCP:** `acc config backups [<path>] [--json] [--rescan]`, `acc config diff <path> [--id <id>]`, `acc config restore <path> [--id <id>] [--yes]`
- **Cài đặt:** `ACC_HOME` quyết định nơi lưu các bản sao và `index.jsonl`
- **Giới hạn:** Diff và restore mặc định dùng bản sao mới nhất của đường dẫn. Lệnh restore hỏi xác nhận trừ khi bạn truyền `--yes`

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

Mô tả: Liệt kê, xem, tạo và đổi role preset (hồ sơ agent có model, mức effort và cờ chỉ-đọc), in cờ khởi chạy của một vai trò cho một tool, và xuất vai trò thành file agent của Claude Code. Xem [Agents](./agents.md) và [Thư viện](./library.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc agent list [--workspace <id>] [--json]` | Mỗi vai trò một dòng: loại, vị trí, model, effort, chỉ-đọc, bật/tắt và model mỗi tool nhận. Trường đặt ở lớp máy hoặc workspace được đánh dấu. Mã thoát 1 khi `roles.yaml` không hợp lệ |
| `acc agent show <name> [--workspace <id>] [--tool <tool>] [--json]` | Vai trò đã gộp, lớp của từng trường, và theo từng tool: model, effort, advisor, trạng thái chỉ-đọc, cờ khởi chạy và cảnh báo |
| `acc agent new <id> [--role <roleType>]` | Tạo agent mới trong registry rồi lint. `--role` điền sẵn model, effort, chỉ-đọc và tool theo loại vai trò |
| `acc agent set <name> [--model <m>] [--effort <e>] [--advisor <m>\|--no-advisor] [--read-only\|--no-read-only] [--tool <tool>] [--workspace <id>]` | Ghi lớp máy của `roles.yaml`, lớp workspace với `--workspace`, hoặc `overrides.<tool>` với `--tool`. Kiểm tra trước và giữ nguyên file khi có lỗi |
| `acc agent unset <name> [<field>...] [--tool <tool>] [--workspace <id>]` | Xoá các trường được nêu khỏi lớp đó, hoặc cả mục khi không nêu trường nào |
| `acc agent flags <name> --tool <claude-code\|kiro\|codex\|cursor> [--workspace <id>] [--model <m>] [--effort <e>] [--shell posix\|powershell\|cmd] [--json]` | In các đối số cần thêm vào lệnh của tool, đã trích dẫn cho shell (mặc định `powershell` trên Windows, `posix` nơi khác). Cảnh báo in ra stderr. `--model` và `--effort` thắng mọi lớp đã lưu. `--json` in kết quả đầy đủ |
| `acc agent export <name>\|--all --tool claude-code [--out <dir>] [--dry-run]` | Không có `--out`: in file agent đã render. Có `--out`: ghi `<dir>/<name>.md`, chỉ thay file mang dấu đánh dấu của ACC |
| `acc agent enable\|disable [--workspace <id>] [--tool claude-code] [--only <a,b>] [--no-sync]` | Bật hoặc tắt xuất file agent của Claude Code cho một workspace (mặc định: thư mục hiện tại), có thể chỉ một tập vai trò, rồi chạy sync trừ khi có `--no-sync` |
| `acc agent sync [repo] [--dry-run] [--force-agents]` | Chạy `acc sync` thường cho repo và chỉ in các dòng của file agent. `--force-agents` còn thay cả file đã sửa nhưng vẫn có dấu đánh dấu của ACC |

- **Mở ở đâu:** [Agents](/library/agents) (danh sách chỉ đọc)
- **CLI / MCP:** `acc agent list`, `acc agent show`, `acc agent new`, `acc agent set`, `acc agent unset`, `acc agent flags`, `acc agent export`, `acc agent enable`, `acc agent disable`, `acc agent sync`. `acc restore [repo] [--force-agents]` nhận cùng cờ
- **Cài đặt:** `registry/agents/` và `<ACC_HOME>/roles.yaml`
- **Giới hạn:** `acc agent sync` bên dưới là một `acc sync` đầy đủ, một đường xử lý và một bảng hash. `set`, `unset`, `enable` và `disable` chỉ ghi `<ACC_HOME>/roles.yaml` và repo. Lệnh con không biết in cách dùng và thoát mã 1. `acc agent new` thoát mã 1 khi lint báo vấn đề, sau khi in từng dòng. `--shell cmd` từ chối giá trị có `%` hoặc `!`. Kết quả cho Cursor được đánh dấu chưa kiểm thử.

## `acc team`

Mô tả: Liệt kê, áp dụng và xem một file team: tập các vai trò agent cùng làm một việc, mỗi vai trò có một vị trí (`chief`, `director` hoặc `specialist`). Giai đoạn 1 của team mode chỉ đổi vai trò, model và prompt mà `acc agent` gộp ra; nó không mở session nào và không đổi tool MCP nào. Xem [Agents](./agents.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc team list [--json]` | Mỗi file trong `<ACC_HOME>/teams` một dòng: id, tiêu đề, số vai trò và nơi đang dùng (`machine` hoặc `ws:<id>`). File không hợp lệ hiện là `invalid`, lỗi in ra stderr và mã thoát 1 |
| `acc team use <id\|file\|url> [--workspace <id>] [--yes] [--dry-run]` | Đọc một team (id trong `<ACC_HOME>/teams`, file cục bộ hoặc URL HTTPS), kiểm tra, rồi in sha256, các vai trò đã gộp theo từng tool, thay đổi so với vai trò hiện tại của bạn và mọi prompt nó thêm vào. Sau đó hỏi trước khi áp dụng, trừ khi có `--yes`. Áp dụng là chép file vào `<ACC_HOME>/teams/<id>.yaml` và ghi `team: <id>` vào `roles.yaml` (mục workspace với `--workspace`, nếu không thì mặc định của máy). `--dry-run` chỉ in, không ghi gì. Không có terminal và không có `--yes` thì không áp dụng gì và mã thoát là 1 |
| `acc team show [--workspace <id>] [--tool <tool>] [--json]` | Team đang dùng và các vai trò của nó: vị trí, model, effort, chỉ-đọc và model mỗi tool nhận. Tool không có model cho một bậc (Codex và Cursor không có sẵn) hiện `inherit` kèm cảnh báo |

- **Mở ở đâu:** Chưa có (dashboard sẽ có bộ chọn team ở bản sau).
- **CLI / MCP:** `acc team list`, `acc team use`, `acc team show`. Chưa có tool MCP.
- **Cài đặt:** `<ACC_HOME>/teams/<id>.yaml` và khoá `team:` trong `<ACC_HOME>/roles.yaml` (ở cấp trên cùng, hoặc dưới `workspaces.<id>`).
- **Giới hạn:** File team chỉ chứa dữ liệu: `schemaVersion`, `id`, `title`, `roles`, `tiers`, `limits` và `watchdog`. Nó không thể mang hook, MCP server hay rule. `limits.maxLive` từ 1 đến 3 và `watchdog.stuckMinutes` từ 2 đến 120; giá trị ngoài khoảng làm file bị từ chối. File lớn hơn 256 KB bị từ chối. URL phải là HTTPS (HTTP thường chỉ cho `localhost`). `id` phải trùng tên file. Muốn thôi dùng team, xoá khoá `team:` khỏi `roles.yaml`. Đọc team từ home repo chưa có. Giới hạn và watchdog được kiểm tra và hiển thị nhưng chưa có gì thực thi chúng.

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
| `acc rules corrections [--workspace <id>] [--rule <id>] [--since 30d] [--limit n] [--json]` | Liệt kê các lần người dùng sửa lỗi agent, mới nhất trước, kèm số lần theo từng rule. `--since` nhận `7d`, `12h`, `2w`, `30m` hoặc ngày ISO. `--limit` mặc định 50 |
| `acc rules audit [<workspace>] [--rule <id>] [--json]` | Tách rule thành các câu (mỗi mục danh sách, mỗi đoạn văn) và cho từng câu một kết luận: `enforced` (repo đã kiểm tra rồi), `enforceable` (có thể giữ bằng một công cụ kiểm tra), `partly`, `prose` (không công cụ nào kiểm tra được) hoặc `conflict` (cấu hình repo mâu thuẫn với rule). Khi có cách kiểm tra, lệnh in gợi ý kèm file cần sửa, đoạn cần thêm và lệnh để xác nhận. Có workspace thì dùng các rule workspace đó nhận được và dữ kiện repo của nó; không có thì kiểm các rule registry và thư viện, không có dữ kiện repo. Thứ tự: `conflict` trước, rồi câu bị sửa nhiều nhất trong 30 ngày, rồi theo kết luận và số token |
| `acc rules audit dismiss <statement-id> [--workspace <id>]` | Đánh dấu một kết quả là `dismissed`. Kết quả đó ẩn đi khi câu rule và dữ kiện repo không đổi. Chỉ cần `--workspace` khi nhiều workspace cùng có câu đó |
- **Mở ở đâu:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc rules scan`, `acc rules brief`, `acc rules migrate`, `acc rules corrections`, `acc rules audit`; MCP có `generate_repo_rules` và `record_correction`
- **Cài đặt:** `ACC_HOME`
- **Giới hạn:** `scan` và `brief` cần id workspace. Thiếu thì in `Usage: acc rules scan <workspace> [--json] | brief <workspace> | migrate | corrections | audit` và thoát mã 1. `migrate` giữ nguồn. `corrections` chỉ đọc `acc.db`, không có dữ liệu thì in `No corrections yet.` `audit` không bao giờ sửa file lint, kiểu hay test: chỉ gợi ý. Kết quả lưu trong `acc.db` (bảng `rule_audit_findings`) khi file đó đã có; chưa có thì không lưu gì. Workspace phải được ACC biết (chạy `acc sync` trong repo). `--llm` và `--resolve` chưa có, lệnh từ chối chúng.

## `acc hooks`

Mô tả: Cài, gỡ và xem trạng thái hook ghi lại session của agent. Xem [Session](./sessions.md).

| Cú pháp | Chức năng |
| --- | --- |
| `acc hooks install [ws...]` | Cài hook cho workspace nêu tên (mặc định workspace hiện tại) |
| `acc hooks install --all` | Cài cho mọi workspace |
| `acc hooks install --target <t>` | Chọn target: `cursor`, `kiro`, `claude-code`, `codex` (mặc định `cursor` và `kiro`) |
| `acc hooks install --scope workspace\|user` | Cài trong repo hoặc trong thư mục home |
| `acc hooks install --kiro-agent <name>` | Đặt tên agent Kiro CLI để gắn hook |
| `acc hooks install --no-loop-guard` | Cài không kèm bộ chặn vòng lặp (xem [Hooks](./hooks.md#stuck-loop-breaker)) |
| `acc hooks install --dry-run` | In kế hoạch, không ghi |
| `acc hooks uninstall [ws...\|--all] [--target <t>]` | Gỡ hook |
| `acc hooks status [--json]` | Trạng thái hook từng workspace |
| `acc hooks probe on` | Bật probe 24 giờ: hook ghi thêm tên khóa của mỗi payload (không ghi giá trị) |
| `acc hooks probe off` | Tắt probe và in các tên khóa đã thu |

- **Mở ở đâu:** [Hooks](/library/hooks)
- **CLI / MCP:** `acc hooks install`, `acc hooks uninstall`, `acc hooks status`, `acc hooks probe`
- **Cài đặt:** `--target`, `--scope`, `--kiro-agent`; `acc hooks probe` không có đối số thì in trạng thái
- **Giới hạn:** `--scope` chỉ nhận `workspace` hoặc `user`. `--kiro-agent` phải là tên thường và không được bắt đầu bằng `kirocrew-`. Target lạ báo lỗi. Sau khi nâng cấp package nên chạy lại `acc hooks install`. Không cho lệnh con thì mặc định là `status`; lệnh con sai in `Usage: acc hooks install|uninstall|status|probe` và thoát mã 1.

## `acc guard`

Mô tả: Cài đặt của bộ chặn vòng lặp, hook duy nhất của ACC có thể chặn một lần gọi tool. Xem [Hooks](./hooks.md#stuck-loop-breaker).

| Cú pháp | Chức năng |
| --- | --- |
| `acc guard status [--json]` | Cho biết guard đang bật hay tắt, ngưỡng, cửa sổ thời gian và số file trạng thái phiên |
| `acc guard loop on` | Bật guard (mặc định) |
| `acc guard loop off` | Tắt guard ngay. Các mục hook vẫn nằm trong cấu hình agent và cho qua mọi lần gọi |
| `acc guard loop on --threshold <n> --ttl <phút>` | Đổi số lần lỗi giống nhau (2 đến 10, mặc định 3) và cửa sổ chặn (1 đến 120 phút, mặc định 15) |
| `acc guard reset` | Xóa mọi file trạng thái vòng lặp |

- **Mở ở đâu:** [Hooks](/library/hooks)
- **CLI / MCP:** `acc guard status`, `acc guard loop`, `acc guard reset`
- **Cài đặt:** `<ACC_HOME>/guard.json`. Biến môi trường `ACC_LOOP_GUARD=off` tắt guard cho một lần chạy agent, `ACC_LOOP_GUARD_THRESHOLD=<n>` ghi đè ngưỡng
- **Giới hạn:** `--threshold` và `--ttl` phải là số nguyên trong khoảng trên, nếu không lệnh báo lỗi và không đổi gì. Lệnh con sai in `Usage: acc guard status [--json] | loop on|off [--threshold n] [--ttl minutes] | reset` và thoát mã 1.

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
| `acc sessions alerts [--open] [--workspace <id>] [--json]` | Liệt kê cảnh báo. Dùng JSON để xem bằng chứng. |
| `acc sessions watch [--interval 30s]` | Chạy watchdog khi server ACC chưa chạy. |
| `acc sessions actions [off\|nudge\|nudge-then-stop] [--workspace <id>] [--json]` | Xem hoặc đặt việc watchdog được làm với phiên có cảnh báo mà server ACC đang chạy. Cần `--workspace` để đặt chế độ. Mặc định là `off`. |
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

### Phê duyệt gateway

Xem chính sách, đặt quy tắc cho một hoặc mọi tool, hoặc xem các lần gọi trong bảy ngày gần nhất. Xem [MCP](./mcp.md).

```sh
acc gateway status [--workspace <id>]
acc gateway on --workspace <id> [--dry-run] [--yes]
acc gateway off --workspace <id> [--dry-run]
acc gateway pin <kind> <id> --workspace <id> [--dry-run] [--yes]
acc gateway unpin <kind> <id> --workspace <id> [--dry-run]
acc gateway stubs on|off --workspace <id> [--dry-run]
acc gateway import [repo] [--from cursor|kiro|claude|codex|all] [--dry-run] [--remove-originals]
acc gateway policy list [--workspace <id>]
acc gateway policy set <server>/<tool|*> allow|ask|deny [--workspace <id>]
acc gateway calls [--workspace <id>] [--since 7d]
```

### Secret và đăng nhập của gateway

Secret của MCP server nằm trong kho secret của hệ điều hành, không bao giờ nằm trong file của repo, file thư viện hay `acc.db`. Cấu hình server gọi secret bằng `${secret:<name>}` trong `env` hoặc `headers`; gateway chỉ thay giá trị thật khi khởi động server, và đổi giá trị đó thành `[secret:<name>]` trong mọi thứ server trả về. `acc install` một MCP server sẽ chuyển từng credential (khóa như `TOKEN`, `API_KEY`, `PASSWORD`, `Authorization`, hoặc giá trị trông như token) vào kho và giữ lại tham chiếu. Tên là kebab-case chữ thường. Giá trị đến từ stdin hoặc ô nhập ẩn, không bao giờ từ dòng lệnh.

```sh
acc secret set <name>        # ô nhập ẩn; pipe vào stdin cũng được
acc secret list              # tên và backend, không bao giờ in giá trị
acc secret rm <name>
acc gateway login <server>   # server OAuth: mở trình duyệt, lưu token thành oauth-<server>
```

Backend là Keychain của macOS, Secret Service của Linux (`secret-tool`), DPAPI của Windows (bản mã nằm ở `<ACC_HOME>/secrets/<name>.dpapi`, chỉ tài khoản Windows của bạn giải mã được) hoặc, khi không có cái nào, một file mode 600 trong `<ACC_HOME>/secrets/`. `ACC_SECRET_BACKEND=file|keychain|secret-service|dpapi` ép dùng một backend. Giá trị là một dòng, tối đa 16.384 ký tự. `acc doctor` cảnh báo khi một tham chiếu chưa có giá trị, khi backend không chạy hoặc chỉ là file thường, và khi file MCP của agent chứa giá trị thật vì chính agent khởi động server đó.

`acc gateway login <server>` dùng cho server có URL, trong registry (ví dụ `figma`) hoặc đã cài. Lệnh lắng nghe trên `127.0.0.1` để nhận một lần chuyển hướng, chờ tối đa 5 phút và in đường dẫn đăng nhập phòng khi trình duyệt không mở. Trước khi chạy lệnh này, `find_mcp` báo trong `errors`: `<server> needs sign-in. Run: acc gateway login <server>`.
