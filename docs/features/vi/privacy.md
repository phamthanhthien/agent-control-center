---
title: Riêng tư và dữ liệu trên đĩa
order: 15
icon: shield
summary: ACC lưu gì trong ~/.acc, công tắc nội dung, che secret và tên, sao lưu, thùng rác workspace và những gì rời khỏi máy.
---

# Riêng tư và dữ liệu trên đĩa

Dữ liệu của ACC nằm trên máy bạn, trong `~/.acc`. Không có server ACC và không có tài khoản. Nội dung phiên (prompt, câu trả lời, đầu ra tool, diff) không được gửi đi đâu.

## Thư mục `~/.acc`
Thư mục dữ liệu mặc định. Đổi bằng biến `ACC_HOME`. Thư mục `~/.acc` được tạo với quyền `0700`; bản sao lưu cơ sở dữ liệu được đặt quyền `0600`.

| Đường dẫn | Nội dung |
| --- | --- |
| `acc.db` | Cơ sở dữ liệu SQLite: workspace, file được quản lý, lần sync, drift, phiên, memory, công tắc |
| `machine.yaml` | `machineId`, `accPath`, `telemetry`, `profiles`, `kiroCliAgent`, `experimental` |
| `roles.yaml` | Role preset: lựa chọn model, effort và chỉ-đọc cho từng vai trò. Không chứa nội dung phiên hay bí mật (vai trò định nghĩa ở đó có thể kèm nội dung prompt riêng) và không rời khỏi máy |
| `content/` | Nội dung phiên, nén gzip, mỗi phiên một thư mục (`content/<yyyy-mm>/<session-id>/content.ndjson.gz`) |
| `content-spool/`, `spool/` | Hàng đợi hook ghi tạm trước khi ingest |
| `backups/` | Nội dung file cấu hình trước khi ghi và nhật ký siêu dữ liệu `index.jsonl` |
| `content.json` | Danh sách repo đang ghi nội dung, hook đọc file này |
| `bin/` | Script hook (`acc-hook.mjs`) và `acc-cli.json` (node và `acc.js` đã ghi) |
| `models/` | Mô hình embedding của memory, tải về khi cần |
| `tools/<id>/` | Công cụ cài qua `acc tools` |
| `secrets/` | Chỉ khi hệ thống không có kho secret: secret của MCP server dưới dạng file mode 600, hoặc bản mã DPAPI (`<name>.dpapi`) trên Windows. Không bao giờ nằm trong `acc.db` |
| `archify/` | Sơ đồ do `acc archify build` tạo |
| `trash/` | Workspace đã xoá, giữ 30 ngày |
| `project/<workspace-id>/` | Rule riêng của từng repo |
| `telemetry.on`, `probe.on` | Cờ bật telemetry và probe |
| `mcp-repair.log` | Nhật ký khi hook sửa entry MCP cấp người dùng |

- **Mở ở đâu:** [Paths & database](/settings/system), mục **Paths** (chỉ đọc)
- **CLI / MCP:** `acc db path` in đường dẫn `acc.db`
- **Cài đặt:** `ACC_HOME`
- **Giới hạn:** Danh sách trên là các thư mục mà code ghi; không phải thư mục nào cũng tồn tại trên mọi máy (ví dụ `models/` chỉ có sau khi dùng tìm kiếm theo nghĩa)

## `acc.db` và `machine.yaml`
`acc.db` giữ trạng thái; `machine.yaml` giữ thông tin máy và thiết lập cá nhân. `acc db migrate` áp dụng migration, `acc db reset` xoá `acc.db` cùng công tắc rule và skill và lịch sử của chúng.

- **Mở ở đâu:** [Paths & database](/settings/system) cho đường dẫn và thông tin `acc.db`; [About](/settings/about) cho máy
- **CLI / MCP:** `acc db path|migrate|backup [--with-content]|reset [--yes]`
- **Cài đặt:** Khối `telemetry:` trong `machine.yaml` (`enabled`, `shell`, `retention.days`), khối `profiles:` cho profile cá nhân
- **Giới hạn:** `acc db reset` hỏi xác nhận, `--yes` bỏ qua câu hỏi. Chạy `acc db backup` trước

## Công tắc nội dung phiên
Mỗi repo có một công tắc ghi nội dung. Mặc định bật (repo không có dòng riêng là bật). Khi tắt, ACC chỉ ghi metadata từ lúc đó; nội dung đã lưu vẫn còn cho tới khi bạn xoá.

- **Mở ở đâu:** [Privacy](/settings/privacy), mục **Session content**
- **CLI / MCP:** `acc content on|off [--workspace <id>]`, `acc content status [--json]`
- **Cài đặt:** Trạng thái lưu trong bảng `workspace_content` của `acc.db`
- **Giới hạn:** Không truyền `--workspace` thì lệnh lấy workspace tìm được từ thư mục hiện tại, nếu không tìm ra thì báo `Pass --workspace <id>`. Id không tồn tại báo `Unknown workspace`. `status` in số phiên, số bản ghi, dung lượng và ngày cũ nhất mỗi repo. Công tắc không áp dụng cho chat chạy qua chính ACC (`acc run`, trang Agents): nội dung của chúng luôn được lưu, vì không có thì trang chat trống sau khi tải lại

## Xoá nội dung phiên (`acc content purge`)
Xoá nội dung đã lưu (prompt, câu trả lời, đầu ra tool, diff). Metadata của phiên còn lại. Nội dung cũng tự bị xoá sau 30 ngày (`CONTENT_RETENTION_DAYS`), việc dọn chạy khi ingest, mỗi ngày một lần.

- **Mở ở đâu:** [Privacy](/settings/privacy) hiển thị lệnh `acc content purge --workspace <id> --yes` kèm nút sao chép
- **CLI / MCP:** `acc content purge [--workspace <id>] [--before <date>] [--yes]`; `acc sessions prune [--all --yes]`
- **Cài đặt:** `--before` nhận ngày dạng `2026-11-01` hoặc thời điểm ISO đầy đủ
- **Giới hạn:** Không có `--yes` lệnh chỉ in cảnh báo và thoát với mã lỗi. Không có `--workspace` thì xoá cho mọi workspace. `acc sessions prune --all --yes` xoá mọi phiên, event, lệnh gọi MCP và toàn bộ nội dung

## Che secret trước khi ghi
Mọi nội dung đi qua bộ lọc secret trước khi vào spool hoặc `content/`; ingest lọc lại phần nó thêm. Thay bằng thẻ dạng `[REDACTED:<loại>]`. Các loại nhận ra: private key, JWT, token GitHub, token npm, khoá AWS, khoá GCP, token Slack, khoá Stripe, khoá API `sk-...`, `Bearer` và `Basic`, mật khẩu trong chuỗi kết nối, header như `Authorization` và `Cookie`, và giá trị gán cho tên kiểu `password`, `token`, `secret`.

- **Mở ở đâu:** [Sessions](/sessions), mục **What ACC stores** trong chi tiết phiên
- **CLI / MCP:** Không có
- **Cài đặt:** Không có
- **Giới hạn:** Mỗi trường văn bản giữ tối đa 48.000 ký tự, phần dư bị cắt và đánh dấu. Diff tối đa 200.000 ký tự. Không bao giờ lưu: file `.env`, `~/.ssh`, `~/.aws`, token hay chi phí. Bộ lọc dựa trên mẫu, không đảm bảo bắt hết mọi secret

## Secret của MCP server
Token hoặc khóa mà một MCP server cần được giữ trong kho secret của hệ điều hành: Keychain của macOS, Secret Service của Linux hoặc DPAPI của Windows. Khi hệ thống không có kho nào, ACC dùng file mode 600 trong `<ACC_HOME>/secrets/` và `acc doctor` sẽ cảnh báo. Cấu hình server chỉ chứa tham chiếu `${secret:<name>}`. Giá trị được đọc khi gateway khởi động server và chỉ chuyển cho tiến trình đó (biến môi trường hoặc header HTTP). Giá trị bị đổi thành `[secret:<name>]` trong những gì server trả về, và không bao giờ vào file của repo, `<ACC_HOME>/library/`, `registry/`, `acc.db`, log, prompt hay nội dung phiên. Token của lần đăng nhập OAuth cũng được giữ như vậy, dưới tên `oauth-<server>`.

- **Mở ở đâu:** Trong terminal
- **CLI / MCP:** `acc secret set|list|rm <name>`, `acc gateway login <server>`, `acc doctor`; `acc install` một MCP server sẽ chuyển credential của nó vào kho
- **Cài đặt:** `ACC_SECRET_BACKEND=file|keychain|secret-service|dpapi` ép dùng một backend
- **Giới hạn:** Server do chính agent khởi động (không đi qua gateway) không thể hỏi ACC lấy secret, nên file mà ACC giữ ngoài git (`delivery: local`) chứa giá trị ở dạng văn bản thường và `acc doctor` sẽ báo; file được commit giữ nguyên tham chiếu. Giá trị là một dòng, tối đa 16.384 ký tự. Gỡ một server đã cài không xóa secret của nó: chạy `acc secret rm <name>`. Kho của Windows chỉ tài khoản Windows của bạn đọc được, nên file chép sang tài khoản hoặc máy khác không giải mã được
## Telemetry
Telemetry ghi phiên agent (qua hook) và lệnh gọi MCP vào `acc.db` trên máy. Tắt thì hook và máy chủ MCP không ghi gì mới, nên phiên mới không xuất hiện ở trang Sessions. Sự kiện drift là trạng thái của `acc sync`, được ghi dù công tắc bật hay tắt. Metadata được dọn sau 180 ngày mặc định.

- **Mở ở đâu:** [Privacy](/settings/privacy) có công tắc **Telemetry**, là công tắc thật của máy: bật hoặc tắt sẽ tạo hoặc xoá `~/.acc/telemetry.on`, giống `acc telemetry on|off`. Trang đọc trạng thái này khi tải, nên đổi bằng CLI cũng hiện ra sau khi làm mới. Mặc định tắt cho đến khi `acc hooks install` hoặc `acc telemetry on` bật nó
- **CLI / MCP:** `acc telemetry on|off` (`acc telemetry status` hoặc không đối số thì in trạng thái), `acc hooks probe on|off`
- **Cài đặt:** `telemetry.retention.days` và `telemetry.shell` (`off`, `program`, `program+sub`; mặc định `program+sub`) trong `machine.yaml`. Cờ thật nằm ở file `~/.acc/telemetry.on`, do `acc telemetry on|off` tạo và xoá
- **Giới hạn:** Không có gì rời máy. `acc hooks probe on` tự hết hạn sau 24 giờ. Phiên được nhập bằng `acc sessions import` tính hạn lưu từ lúc nhập, không phải từ lúc xảy ra

## Che tên (Redact names)
Che tên và đường dẫn của workspace, repo và máy trên giao diện, dùng trước khi chia sẻ ảnh chụp màn hình. Nội dung phiên cũng bị ẩn khi bật.

- **Mở ở đâu:** [Display](/settings/display), mục **Redact names**
- **CLI / MCP:** Không có
- **Cài đặt:** Lưu trong `localStorage` của trình duyệt (khoá `acc-redact`)
- **Giới hạn:** Chỉ che giao diện, không đổi dữ liệu trên đĩa. Áp dụng theo từng trình duyệt

## Sao lưu
`acc db backup` sao chép `acc.db` thành `acc.db.<thời điểm>.bak` cạnh file gốc, quyền `0600`. Nội dung phiên mặc định không được sao chép; thêm `--with-content` để sao chép thư mục `content/` thành `<bản sao>.content`.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc db backup [--with-content]`
- **Cài đặt:** Không có
- **Giới hạn:** Để khôi phục cơ sở dữ liệu, chép file `.bak` lại thành `acc.db` khi mọi tiến trình ACC đã dừng. Chạy `acc init` để tạo cơ sở dữ liệu nếu chưa có

## Sao lưu file cấu hình

Trước khi ghi đè file cấu hình hiện có bên ngoài `ACC_HOME`, ACC lưu nội dung trước đó vào `<ACC_HOME>/backups/<yyyy-mm-dd>/<id>-<tên-file>`. Quy tắc này áp dụng cả khi hook sửa MCP đầu phiên. Trên hệ thống dùng quyền Unix, thư mục sao lưu có quyền `0700`, còn bản sao và file chỉ mục có quyền `0600`. Bản sao có thể chứa token trong cấu hình.

- **Mở ở đâu:** Trong terminal
- **CLI / MCP:** `acc config backups [<path>] [--json] [--rescan]`, `acc config diff <path> [--id <id>]`, `acc config restore <path> [--id <id>] [--yes]`
- **Cài đặt:** `ACC_HOME` quyết định nơi lưu các bản sao và `index.jsonl`
- **Giới hạn:** Khi ingest dọn dẹp hằng ngày, ACC giữ 10 bản mới nhất cho mỗi đường dẫn và mọi bản chưa đủ 30 ngày. Nếu bản gần nhất có cùng nội dung, ACC dùng lại bản đó. Các bản sao lưu kiểu cũ được giữ ở thế hệ 0

## Thùng rác workspace (30 ngày)
`acc workspace delete` gỡ file ACC đã ghi vào repo, bỏ repo khỏi các file hook, rồi chuyển phiên, memory, lịch sử sync, drift, công tắc và handoff của repo ra khỏi `acc.db` vào `trash/<id>@<thời điểm>.db`. Sau 30 ngày mục đó bị xoá hẳn. Trong thời gian đó có thể hoàn tác.

- **Mở ở đâu:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc workspace delete <id> --yes`, `acc workspace undelete <id>`, `acc workspace deleted`, `acc workspace disable|enable <id>`
- **Cài đặt:** Không có
- **Giới hạn:** Thiếu `--yes` thì lệnh chỉ mô tả việc sẽ làm. Sau `undelete` phải chạy `acc sync <repo>` để ghi lại file. `disable` chỉ dừng sync, file vẫn giữ

## Những gì rời khỏi máy
Không có dữ liệu ACC nào được gửi lên server của ACC; không có server như vậy. Dashboard chỉ nghe `127.0.0.1` và các hành động ghi từ chối request tới host khác. Những việc có kết nối mạng đều do bạn chủ động.

- **Mở ở đâu:** [Privacy](/settings/privacy)
- **CLI / MCP:** `acc memory review` chạy qua một agent CLI bạn đã dùng; `acc run <kiro|cursor|claude|codex|hermes> "<prompt>"` chạy agent (cần `experimental.acp`); `acc tools install <id>` tải công cụ theo phiên bản ghim, với telemetry của công cụ bị tắt
- **Cài đặt:** `acc experimental acp on|off|status`
- **Giới hạn:** Các agent bạn dùng (Cursor, Kiro, Claude Code, Codex) tự gửi dữ liệu theo chính sách của chúng; ACC không kiểm soát việc đó. Mô hình embedding tải về `~/.acc/models` lần đầu dùng
