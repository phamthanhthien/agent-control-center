---
title: Cài đặt
order: 11
icon: settings
summary: Mọi trang trong Settings của dashboard: Health, AI tools, Machines, Onboarding, Display, Privacy, Memory, Spec Kit flow, Context budget, Paths & database và About.
---

# Cài đặt

Settings gom các trang chỉnh và kiểm tra ACC trên máy này. Menu con chia bốn nhóm: **Health** đứng riêng; **Setup** (AI tools, Machines, Onboarding); **Preferences** (Display, Privacy, Memory, Spec Kit flow, Context budget); **System** (Paths & database, About). Các thao tác ghi chỉ nhận yêu cầu từ `127.0.0.1`. Phần giải thích sâu về trí nhớ nằm ở [Trí nhớ dài hạn](./memory.md).

## Health

Mô tả: chạy cùng các kiểm tra như `acc doctor` và hiện kết quả từng dòng với mức `ok`, `warn` hoặc `fail`. Ngoài ra có bốn bộ đếm: **Workspaces**, **Sessions today**, **MCP calls today** (từ bảng `mcp_calls`), **Open drift**.

- **Mở ở đâu:** [Settings → Health](/settings/health). Nút **Settings** trên menu chính cũng mở trang này.
- **CLI / MCP:** `acc doctor`, `acc lint`.
- **Cài đặt:** không có. Nút **Run doctor** chạy lại kiểm tra và làm mới trang; nó không sửa gì.
- **Giới hạn:** trang tự chạy doctor mỗi lần mở. Dòng nào không đúng dạng `ok|warn|fail <nội dung>` được giữ lại như một cảnh báo. Bộ đếm là số từ database; không có database thì bằng 0.

## AI tools

Mô tả: mỗi adapter (Cursor, Kiro, AGENTS.md, Claude Code, Codex và adapter tự thêm) là một thẻ với công tắc bật hoặc tắt, các thẻ thuộc tính, số workspace, số file và trạng thái **Synced**, **Drift** hoặc **Disabled**. Bên dưới có bảng **Target × Workspace** cho biết mỗi repo dùng adapter nào (`ok`, số file drift, số file `skipped` vì đã được git theo dõi, hoặc `off`).

- **Mở ở đâu:** [Settings → AI tools](/settings/ai-tools).
- **CLI / MCP:** `acc target list`, `acc target enable <id>`, `acc target disable <id>`, `acc sync [repo]`.
- **Cài đặt:** công tắc của thẻ ghi `enabled` của adapter đó vào `targets` trong `acc.config.yaml` (đúng một file `acc.config.yaml` của ACC đang dùng). Tắt một adapter đang bật hỏi xác nhận. Việc đổi chỉ có hiệu lực ở các file thật sau lần `acc sync` kế tiếp.
- **Giới hạn:** nút **Add adapter** (hộp thoại với nguồn Built-in, Local file, npm), nút **Remove** của adapter tự thêm và nút **Configure** hiện chỉ là giao diện mẫu, không chạy lệnh nào. `acc target add` và `acc target remove` được ghi trong spec nhưng CLI hiện chỉ có `list`, `enable`, `disable`.

## Machines

Mô tả: danh sách các máy dùng chung registry này, chỉ đọc. Mỗi máy là một thẻ: hệ điều hành, machine id, phiên bản `acc` và Node, phiên bản rule gần nhất, thời điểm phát hiện, lần sync hoặc lần thấy cuối, số file drift đang mở và nhãn **Online** (máy này) hay **Behind rules@x** (máy tụt phiên bản rule). Bảng **Workspaces per machine** liệt kê repo, đường dẫn, phiên bản rule, trạng thái, lần sync cuối và số drift.

- **Mở ở đâu:** [Settings → Machines](/settings/machines). Từ bảng bấm tên repo để mở trang repo ở [Workspaces](/workspaces).
- **CLI / MCP:** `acc init` (đăng ký máy), `acc sync`, `acc status [repo]`.
- **Cài đặt:** không có. Máy được phát hiện tự động khi chạy `acc init` (hostname, OS, machine id); nút **Add machine** bị khoá và ghi "Not available".
- **Giới hạn:** dashboard chỉ hiện điều mỗi máy đã báo lần sync cuối, không với tới được máy đang tắt. Chạy `acc sync` trên chính máy đó. Máy chưa có lần sync nào không có dòng trong bảng.

## Homes

Mô tả: các home repo đã thêm trên máy này (xem [Home repo](./workspaces.md)). Mỗi thẻ cho biết id và tiêu đề của home, thư mục, git remote, nhánh hoặc tag và commit đã áp dụng gần nhất (với bản clone), nó chứa gì (rule, skill, prompt, role preset, rule theo dự án, manifest workspace, team và file memory) và các workspace đang dùng nó, mỗi workspace kèm manifest đã khớp, cách khớp (git remote, tên thư mục hay gắn thủ công) và số trường khác manifest. **Thêm home** nhận một URL git hoặc đường dẫn thư mục và một nhánh hoặc tag tùy chọn, cho xem home chứa gì cùng các rule áp dụng ở mọi prompt, và chỉ thêm sau khi bạn xác nhận. **Kiểm tra cập nhật** fetch một home đã clone và cho biết có commit mới đang chờ không; **Pull** sau đó liệt kê các commit mới và file thay đổi rồi fast-forward sau khi bạn xác nhận. **Gỡ** làm ACC quên home và có thể xóa luôn bản clone do ACC tạo. Mỗi hộp thoại hiện lệnh `acc home` làm đúng việc đó.

- **Mở ở đâu:** [Settings → Homes](/settings/homes). Trong một thẻ, bấm tên workspace để mở trang repo ở [Workspaces](/workspaces).
- **CLI / MCP:** `acc home add`, `acc home list`, `acc home pull`, `acc home remove`, `acc home status`, `acc home reset` (xem [CLI](./cli.md)). Trang cần server cục bộ (`acc server start`).
- **Cài đặt:** danh sách `homes:` trong `~/.acc/machine.yaml`, do Thêm home và Gỡ ghi. Bản clone nằm ở `<ACC_HOME>/home/<id>/`.
- **Giới hạn:** trang liệt kê home từ file và không gọi git khi tải, nên một pull đang chờ chỉ hiện sau khi bấm **Kiểm tra cập nhật**, lệnh này chạy `git fetch`. Một pull không fast-forward được (clone có sửa cục bộ, lịch sử bị viết lại, có thư mục `registry/hooks`, `registry/mcp` hoặc `registry/tools` mới, `acc.home.yaml` hỏng) được hiện kèm lý do và để nguyên. Pull áp dụng đúng commit bạn đã xem: nếu remote đã đổi từ lúc đó, nó yêu cầu xem lại. Thêm home với URL git cũng áp dụng đúng commit đã hiện. Thư mục cục bộ được đọc đúng như trên đĩa, không có gì để pull và không bao giờ bị Gỡ xóa. Memory mà home đã thêm vẫn còn sau khi Gỡ.

## Onboarding

Mô tả: trình hướng dẫn sáu bước cho lần chạy đầu: **Machine**, **Tools** (công cụ tìm thấy trên máy), **Registry**, **First workspace**, **Targets**, **Finish**. Khung **CLI equivalent** hiện các lệnh tương ứng với lựa chọn hiện tại và nút sao chép.

- **Mở ở đâu:** [Settings → Onboarding](/settings/onboarding).
- **CLI / MCP:** `acc init [--no-user]`, `acc init --registry <path>`, `acc target enable <ids> --workspace <id>`, `acc sync <id> --dry-run`, `acc sync <id>`.
- **Cài đặt:** các lựa chọn registry, repo, profile, delivery (`local` hoặc `commit`), content mode (`hybrid` hoặc `files`), targets và **Run a dry-run sync first** chỉ dùng để dựng khung CLI mẫu. Chỉ nút **Initialise and open Overview** ghi thật.
- **Giới hạn:** nút cuối chạy đúng `acc init` (tạo `~/.acc/machine.yaml`, `~/.acc/acc.db` và mục MCP cấp user) trong thư mục chạy dashboard; nó không áp dụng đường dẫn registry, repo hay targets bạn chọn ở các bước trước. Thêm repo bằng hộp thoại **Add workspace** ở [Workspaces](/workspaces). Nút **Browse…** bị khoá vì trình duyệt không mở được hộp chọn thư mục; gõ đường dẫn. Bước Tools chỉ phát hiện, không cài gì.

## Display

Mô tả: tuỳ chọn giao diện của trình duyệt này, gồm năm điều khiển và thêm một điều khiển hiện ra khi công tắc experimental đang bật.

| Điều khiển | Giá trị | Tác dụng |
| --- | --- | --- |
| **Theme** | **System** (mặc định), **Light**, **Dark** | System theo hệ điều hành. |
| **Language** | **Tiếng Việt**, **English** | Áp dụng cho sidebar, thanh trên và các trang đã dịch. |
| **Density** | **Default**, **Compact** | Hàng bảng 40 px hoặc 32 px, kèm một hàng xem trước. |
| **Redact names** | bật hoặc tắt | Ẩn tên và đường dẫn workspace, repo, máy, và nội dung các mục trí nhớ. Bật trước khi chụp màn hình. |
| **Run agents from the dashboard** (nhãn **experimental**) | bật hoặc tắt | Bật cờ `experimental.acp`: trang Agents để chat với Kiro hoặc Cursor qua Agent Client Protocol, huy hiệu duyệt hành động rủi ro và lệnh `acc run`. |
| **Số agent chạy cùng lúc** (hiện khi công tắc trên đang bật) | số nguyên, 1 đến 20 | Số tiến trình agent nhiều nhất ACC chạy cùng lúc, tính cả mọi phiên và phiên con. Phiên con nào làm vượt mức này sẽ bị từ chối. Mặc định 6. |

- **Mở ở đâu:** [Settings → Display](/settings/display).
- **CLI / MCP:** `acc experimental acp on|off|status`, `acc run <kiro|cursor> "<prompt>" [--workspace <path>]`.
- **Cài đặt:** Theme, Language, Density và Redact lưu trong `localStorage` của trình duyệt (`acc-theme`, `acc-lang`, `acc-density`, `acc-redact`), không ghi gì lên máy hay database; mỗi trình duyệt có giá trị riêng. Công tắc `experimental.acp` ghi vào `~/.acc/machine.yaml` (`experimental.acp`), mặc định tắt; giới hạn số agent ghi `experimental.acpMaxHosts` ngay cạnh đó.
- **Giới hạn:** công tắc `experimental.acp` cần đã chạy `acc init`; tắt đi chỉ ẩn trang Agents và huy hiệu, phiên đang chạy không bị dừng. Các phiên chạy qua ACC được ghi ở [Sessions](/sessions).

## Chuyển động

Mô tả: các phần đóng mở và ô điều khiển của dashboard có hiệu ứng (thư viện animate-ui). Mục đóng mở (Collapsible) trượt chiều cao và mờ dần: **Events (for debugging)** và các lượt của dòng thời gian trên chi tiết phiên, thẻ sức khoẻ của Sessions, nhóm trong luồng Spec Kit, khung **What the agent is told first** của chat cạnh spec, ô Add và Import/Export của trang Memory. Công tắc, ô chọn, nút radio, thanh tiến trình và nhóm nút chọn (Segmented) cũng có chuyển động. Bảng **Events (for debugging)** chỉ vẽ 200 dòng đầu, nút **Show all** hiện phần còn lại.

- **Mở ở đâu:** Mọi trang của dashboard.
- **CLI / MCP:** Không có.
- **Cài đặt:** Không có công tắc riêng; hiệu ứng tôn trọng `prefers-reduced-motion` của hệ điều hành.
- **Giới hạn:** Bảng event gỡ lỗi giới hạn 200 dòng đầu cho tới khi bấm **Show all**, để phiên có hàng nghìn event không làm đơ trang.

## Privacy

Mô tả: ba khối kiểm soát ACC ghi gì trên máy này. Không gì rời khỏi máy.

| Khối | Tác dụng |
| --- | --- |
| **Telemetry** | Công tắc thật của máy: tạo hoặc xoá `<ACC_HOME>/telemetry.on` (xem Giới hạn). |
| **Session content** | Công tắc từng repo cho việc ghi prompt, câu trả lời, đầu vào và đầu ra của tool, thay đổi code. Secret được che trước khi ghi. Nội dung tự xoá sau 30 ngày. Mỗi dòng hiện số phiên, số bản ghi và dung lượng. |
| **Session handoff** | Công tắc toàn cục và theo repo. **Keep handoffs**: tắt thì dừng tạo bản bàn giao mới và xoá các bản đã lưu. **Print the handoff into new sessions**: tắt thì agent chỉ thấy bàn giao khi gọi `resume_context`. Xem [Handoff](./handoff.md). |

- **Mở ở đâu:** [Settings → Privacy](/settings/privacy).
- **CLI / MCP:** `acc telemetry on|off`, `acc content on|off [--workspace <id>]`, `acc content status [--json]`, `acc content purge [--workspace <id>] [--before <date>] [--yes]`, `acc handoff on|off|inject on|inject off [--workspace <id> | --all]`.
- **Cài đặt:** công tắc **Session content** ghi trạng thái nội dung của repo vào `acc.db` và làm mới danh sách thư mục ghi nội dung. Công tắc **Session handoff** ghi vào `acc.db`; bật công tắc toàn cục nghĩa là "về mặc định" (`inherit`), không phải "bật cho mọi repo". Dưới khối **Session content** có đường dẫn thư mục nội dung và lệnh `acc content purge --workspace <id> --yes` để sao chép. Công tắc **Telemetry** lưu `acc-telemetry` trong `localStorage`.
- **Giới hạn:** công tắc **Telemetry** trên trang này giống `acc telemetry on|off`: nó tạo hoặc xoá `<ACC_HOME>/telemetry.on`, file mà hook và máy chủ MCP đọc trước khi ghi. Trang đọc trạng thái thật khi tải. Tắt nội dung chỉ dừng ghi từ bây giờ, nội dung đã lưu ở lại đến khi hết 30 ngày hoặc bạn chạy `acc content purge`. Ghi bàn giao mặc định bật và cần hook của ACC. Việc đưa bản bàn giao vào phiên mới (`inject`) mặc định tắt (`defaults.inject: off`); công tắc của repo hoặc công tắc toàn cục bật nó.

## Memory

Mô tả: cách ACC biến phiên thành trí nhớ. Trang gồm các khối: **Memory status** (cùng số liệu với `acc memory doctor`), **LLM extraction** (CLI đọc phiên, số lần gọi mỗi tool mỗi ngày, tự duyệt, hạn mức duyệt, **Only inject confirmed memories**, mức dùng hôm nay và liên kết tới mục đang chờ ở tab **To review**), bảng **Per repo**, thẻ **Hybrid search**, thẻ **Session-start block** (dung lượng tổng, bàn giao, hồ sơ, trí nhớ theo repo), **Imported sessions in unknown folders** và **Extraction log**.

- **Mở ở đâu:** [Memory → Settings](/memory/settings).
- **CLI / MCP:** `acc memory doctor`, `acc memory llm kiro|cursor|off [--repo <id> | --all]`, `acc memory auto-review off|tag|apply|inherit [--repo <id> | --all] [--limit n]`, `acc memory confirmed-only on|off`, `acc memory on|off`, `acc memory vectors on|off|status`, `acc memory unassigned`, `acc memory runs`. Chi tiết từng lệnh: [Trí nhớ dài hạn](./memory.md).
- **Cài đặt:** mọi điều khiển ghi vào bảng `memory_settings` trong `acc.db`: dòng `*` cho toàn cục, dòng theo repo cho từng repo. Ô số lần gọi nhận số nguyên từ 0 đến 500. Hàng **Same as all repos** trong bảng Per repo xoá giá trị riêng của repo.
- **Giới hạn:** hạn mức rút trích theo ngày chỉ chỉnh được ở đây, không có lệnh CLI. Khối **Session-start block** trống nếu chưa repo nào bật `acc memory inject on`.

## Spec Kit flow

Mô tả: công tắc mặc định của sáu bước lõi của Spec Kit: `specify`, `clarify`, `plan`, `tasks`, `implement`, `converge`. Thứ tự cố định. Một spec có thể tự bật hoặc tắt bước ở màn hình riêng của nó, và giữ lựa chọn đó khi bạn đổi mặc định ở đây.

- **Mở ở đâu:** [Library → Spec Kit → Defaults](/library/speckit/defaults).
- **CLI / MCP:** không có công tắc tương ứng. `acc speckit status [repo] [--all]` và `acc speckit install [repo]` là việc khác; `acc workflow status [workspace] [--json]` xem trạng thái các spec.
- **Cài đặt:** mỗi công tắc ghi mặc định `on` hoặc `off` của bước vào `acc.db`. Bước chưa lưu mặc định bật.
- **Giới hạn:** đây là mặc định của ACC, không ghi vào Spec Kit, `.specify/` hay `specs/`. Phần mở rộng (extensions) bật sẵn trừ khi bạn tắt trên từng spec.

## Context budget

Mô tả: Các giới hạn đứng sau thanh và cảnh báo của tab **Context budget** ở mọi workspace, tính bằng token ước tính cho mỗi agent: rule luôn bật (mặc định 5.000), mô tả skill và rule (3.000), tổng (15.000) và số skill nhiều nhất một bundle được đưa cho một agent (10). Thanh chuyển sang cảnh báo từ 80% giới hạn và sang đỏ khi vượt. Giới hạn 0 là tắt kiểm tra đó. Bấm **Save limits**; **Back to defaults** xoá các giá trị đã lưu.

- **Mở ở đâu:** [Insights › Budget](/insights/budget).
- **CLI / MCP:** `acc budget thresholds [--set rules=5000 --set total=15000] [--reset]`.
- **Cài đặt:** Giới hạn lưu trong `acc.db` (bảng `context_budget_settings`) và áp dụng cho mọi workspace.
- **Giới hạn:** Giới hạn là số nguyên từ 0 đến 10.000.000. Đổi giới hạn thì ngân sách được tính lại lần tới khi mở tab của workspace.

## Paths & database

Mô tả: trang chỉ đọc với thông tin từ `acc init`. Khối **Paths** hiện đường dẫn database (kèm dung lượng và trạng thái WAL), đường dẫn registry (nhãn **Found** hoặc **Not found**) và nội dung registry (số rule, skill, prompt). Khối **MCP server** hiện kiểu stdio, host của dashboard và một ô cổng HTTP bị khoá.

- **Mở ở đâu:** [Settings → Paths & database](/settings/system). Liên kết **MCP & Hooks** dẫn tới [Library MCP](/library/mcp).
- **CLI / MCP:** `acc db path`, `acc db migrate`, `acc db backup [--with-content]`, `acc db reset [--yes]`, `acc init --registry <path>`, `acc mcp serve [--workspace <id>]`, `acc mcp list`.
- **Cài đặt:** không có; đổi đường dẫn bằng `acc init --registry <path>` (có nút sao chép lệnh).
- **Giới hạn:** MCP chạy bằng stdio do từng agent khởi động như tiến trình con, không mở cổng. Ô **HTTP port** (3738) bị khoá, ghi nhãn **Later**: HTTP transport không thuộc Phase 1. Dòng **Last call** là chữ cố định "No calls recorded", không đọc dữ liệu thật. Dashboard chỉ phục vụ ở `127.0.0.1`.

## Config files

Mô tả: các bản sao ACC giữ trước khi đổi một tệp cấu hình nằm ngoài `~/.acc` (tệp MCP và tệp hook của các agent). Trang liệt kê từng tệp với số bản sao, thời điểm bản sao gần nhất và dòng gần nhất của nhật ký ghi. **History** mở các bản sao của tệp, mới nhất trước, cùng nhật ký ghi (ACC đã làm gì, lúc nào, và lần ghi nào bị từ chối). **View diff** so một bản sao với tệp hiện tại; giá trị dưới các khoá như `token`, `secret` hay `password` được che. **Restore** hỏi xác nhận rồi đặt bản sao về chỗ cũ. Hộp xác nhận hiện lệnh mà nó chạy.

- **Mở ở đâu:** [Settings → Config files](/settings/config-files).
- **CLI / MCP:** `acc config backups [<path>] [--json] [--rescan]`, `acc config diff <path> [--id <id>]`, `acc config restore <path> [--id <id>] [--yes]`. Chi tiết: [Troubleshooting](./troubleshooting.md) và [Privacy](./privacy.md).
- **Cài đặt:** không có. Các bản sao nằm trong `<ACC_HOME>/backups` (thư mục mode `0700`, tệp `0600`). Nhật ký ghi là bảng `config_writes` của `acc.db`; các lần ghi của đường sửa hook chỉ có trong các bản sao.
- **Giới hạn:** chỉ những tệp ACC có bản sao mới hiện ra, và restore chỉ chạy cho các đường dẫn đó. Restore lưu tệp hiện tại trước nên có thể hoàn tác, rồi báo `acc sync --user --dry-run` có định sửa lại tệp hay không. Bản sao do phiên bản ACC đầu tiên giữ (trước khi có chỉ mục) được ghi nhãn **first copy** và chỉ hiện khi biết đường dẫn gốc. Dashboard cần ACC server (`acc server start`).

## File role preset (`roles.yaml`)

Mô tả: Ghi đè cá nhân của role preset nằm trong `<ACC_HOME>/roles.yaml`, cạnh `acc.db` (mặc định `~/.acc/roles.yaml`), không bao giờ nằm trong repo hay registry. Các khoá: `schemaVersion: 1`; `tiers.<tool>.<fast|balanced|strong>` (id model theo từng tool, đè lên bản dựng sẵn); `roles.<tên>` (ghi đè lớp máy hoặc vai trò mới: `description`, `title`, `roleType`, `model`, `effort`, `readOnly`, `tools`, `disallowedTools`, `advisorModel`, `enabled`, `prompt`, `overrides.<tool>`); `workspaces.<id>.roles.<tên>` (như trên, cho một workspace), `workspaces.<id>.export.claude-code` (`true` để ghi `.claude/agents/`) và `workspaces.<id>.only` (một tập vai trò). Sửa bằng tay hoặc bằng `acc agent set|unset|enable|disable`; các lệnh này giữ chú thích và ghi file với quyền `0600`.

- **Mở ở đâu:** Không có trang. [Library › Agents](/library/agents) cho thấy phía registry.
- **CLI / MCP:** `acc agent set|unset|enable|disable|list|show`, `acc doctor`, `acc lint`.
- **Cài đặt:** `ACC_HOME` quyết định vị trí file. Khoá lạ như `env` hay `token` bị từ chối.
- **Giới hạn:** File không qua kiểm tra bị bỏ qua toàn bộ, không gộp một phần, và được báo bởi `acc agent list`, `acc lint` và `acc doctor`. Không có file nghĩa là không ghi đè gì.

## About

Mô tả: trang chỉ đọc về bản build và máy. Khối **This machine**: hostname, hệ điều hành, machine id, phiên bản Node, ngày phát hiện (lúc `acc init`). Khối **About**: phiên bản `acc` CLI và web, bộ rule (`rules@x.y.z`, kèm liên kết tới [Versions](/library/versions)) và phím tắt (`⌘K` mở palette, `g` rồi `o` về Overview, `?` xem phím tắt).

- **Mở ở đâu:** [Settings → About](/settings/about).
- **CLI / MCP:** `acc --help`, `acc release patch|minor|major` (đổi phiên bản bộ rule).
- **Cài đặt:** không có.
- **Giới hạn:** không có cách nhập máy thủ công; máy khác hiện ở [Machines](/settings/machines) sau khi chạy `acc init` ở đó. Phiên bản lấy từ `package.json` ở thư mục chạy dashboard, nên có thể là "—" nếu chạy từ nơi khác.

## Chưa có

- Thêm và gỡ adapter từ trang AI tools (hộp thoại **Add adapter**, nút **Remove**, nút **Configure**) và các lệnh `acc target add` và `acc target remove`: UI chỉ là bản mẫu và CLI chưa có.
- Thêm máy bằng tay ở Machines: nút **Add machine** bị khoá, máy chỉ vào qua `acc init`.
- HTTP transport cho MCP và ô cổng HTTP ở Paths & database: ô bị khoá, MCP chỉ có stdio (ghi chú Phase 1 trong giao diện).
- Công tắc **Telemetry** ở Privacy đổi cờ của cả máy, không phải tuỳ chọn của một trình duyệt. Bật hoặc tắt từ CLI (`acc telemetry on|off`) cho cùng kết quả.
- Trình hướng dẫn Onboarding chưa áp dụng các lựa chọn registry, repo và targets: nút cuối chỉ chạy `acc init`.
