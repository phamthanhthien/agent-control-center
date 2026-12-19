---
title: Phiên làm việc
order: 4
icon: messages
summary: Xem tổng quan, danh sách phiên agent, chi tiết từng phiên, mạch việc, tìm kiếm và bảng lệnh.
---

# Phiên làm việc

Một phiên là một lần chat của agent trong một repo đã đăng ký. Hook trong từng công cụ gửi event về ACC, ACC ghi vào `~/.acc/acc.db` và các trang dưới đây đọc từ đó. Hook cài thế nào: xem [Hook và ingest](./hooks.md).

## Tổng quan

Mô tả: Trang đầu của dashboard. Có mục **Needs you** (file bị sửa tay, hook im lặng, mỗi mục có nút **Review** hoặc **Check**), ba thẻ số (**Workspaces in sync**, **Sessions that got rules** trong 7 ngày qua, **Rules**), bảng workspace kèm trạng thái và số rule bật, và danh sách **Recent activity** (sync, phiên, thay đổi công tắc). Nút **Sync all** sync mọi workspace lần lượt.

- **Mở ở đâu:** [Overview](/), menu **Overview**.
- **CLI / MCP:** Nút **Sync all** tương ứng `acc sync <repo>` chạy cho từng workspace. Trạng thái từng file: `acc status [repo]`. Không có lệnh CLI cho cả trang.
- **Cài đặt:** Không có.
- **Giới hạn:** Thẻ phiên chỉ tính 7 ngày gần nhất. Mục Recent activity lấy tối đa 8 lần sync và 8 phiên gần nhất.

## Danh sách phiên

Mô tả: Bảng các phiên, mỗi dòng có công cụ AI, repo, thời điểm bắt đầu, thời lượng, chế độ và model, số lượt, số tool call, số file sửa, nguồn rule (`MCP`, `In repo`, `None`), số file bị khoá và trạng thái (`Running`, `Idle`, `Ended`, `Error`). Phiên suy ra (`Inferred`) và phiên nhập từ lịch sử (`Imported`) có nhãn riêng. Phía trên có bốn thẻ số của hôm nay (số phiên, tỉ lệ phiên lấy rule, phiên sửa file khoá, tool call lỗi) và bảng **Hook health** có thể thu gọn. Khi chưa cài hook hoặc chưa có event, trang hiện hướng dẫn thay cho bảng.

- **Mở ở đâu:** [Sessions](/sessions), menu **Sessions**.
- **CLI / MCP:** `acc sessions [--ws id] [--target t] [--since 7d] [--status s] [--no-rules] [--locked] [--subagents] [--limit n] [--json]`.
- **Cài đặt:** Bộ lọc nằm trong query string và áp dụng cho toàn bộ danh sách trong database.
- **Giới hạn:** 50 phiên mỗi trang. Phiên đang chạy (`Running`, `Idle`) luôn nằm đầu và có trong mọi khoảng thời gian.

### Bộ lọc

| Bộ lọc | Giá trị | Query |
| --- | --- | --- |
| Repo | một workspace | `repo` |
| AI tool | công cụ | `tool` |
| Feature | feature Spec Kit (chỉ hiện khi chọn repo có feature) | `feature` |
| Status | `running`, `idle`, `ended`, `error` | `status` |
| Time range | `Today` (`range=0`), `Last 7 days`, `Last 30 days` (mặc định), `Last 180 days` | `range` |
| No rules | phiên không lấy rule | `norules=1` |
| Locked file edited | phiên sửa file bị khoá | `locked=1` |

Nút **Clear filters** xoá hết. Các thẻ số phía trên là lối tắt tới bộ lọc tương ứng. Nút **Refresh** tải lại, nút **Threads** mở [Threads](/threads).

## Chi tiết phiên

Mô tả: Trang của một phiên. Thẻ đầu cho biết công cụ, repo, nhánh git, feature Spec Kit, giờ bắt đầu và kết thúc, lý do kết thúc, model, chế độ, bản rules, thời lượng và máy. Mục **Compliance** cho biết phiên có nhận rule không và nguồn (`Got rules (MCP)`, `Got rules (MCP, estimate)`, `Rules in repo only`, `No rules`), liệt kê file khoá và file managed đã sửa, kèm nút sang tab drift. Sau đó là thẻ handoff của phiên (xem [Handoff](./handoff.md)), mục **Memory loaded** (các memory ACC đã đưa vào phiên: lúc bắt đầu qua hook và khi agent hỏi), bảy bộ đếm (`Turns`, `Tool calls`, `Failed`, `Files edited`, `MCP calls`, `Subagents`, `Context peak`), dòng thời gian, bảng file và bảng event gỡ lỗi.

- **Mở ở đâu:** Bấm một dòng ở [Sessions](/sessions), hoặc `/sessions/<id>`. Cũng mở được từ tab Sessions của repo, trang [Threads](/threads) và Command palette.
- **CLI / MCP:** `acc sessions show <id> [--json]`. `<id>` có thể là tiền tố của id.
- **Cài đặt:** Phần nội dung phụ thuộc công tắc content, xem mục Nội dung phiên.
- **Giới hạn:** Phiên của Kiro IDE không có event tool nên chỉ có event file. Phiên `Imported` được đọc từ lịch sử chat của agent, không do hook ghi.

## Dòng thời gian (Trace)

Mô tả: Mục **Timeline** nhóm theo lượt: prompt, từng tool call (đầu vào, kết quả, thời gian, chấm trạng thái `ok`, `failed`, `running`), thay đổi file dạng diff, subagent, lệnh shell theo từng chương trình, rồi câu trả lời. Có ô **Search in this session** lọc lượt theo prompt, câu trả lời hoặc call. Nút **Follow** giữ khung nhìn ở event mới nhất và tự tắt khi cuộn lên. **Auto-scroll** cuộn một lần khi có event mới. **Full screen** mở timeline trong cửa sổ lớn, phím `Esc` đóng.

- **Mở ở đâu:** Phần **Timeline** trong [chi tiết phiên](/sessions).
- **CLI / MCP:** `acc sessions show <id>` in tóm tắt, không in timeline.
- **Cài đặt:** Không có.
- **Giới hạn:** Nút **Follow** và **Auto-scroll** tắt khi phiên đã kết thúc. Nội dung từng bước (prompt, kết quả, diff) chỉ có khi ACC còn lưu nội dung của phiên đó.

## File đã đụng (Files touched)

Mô tả: Bảng các file phiên đã sửa: đường dẫn tương đối theo repo, số lần sửa, số dòng `+ / −`, cờ `locked` hoặc `managed`, và lần sửa cuối. File có nhãn `từ git` (`from git`) là file được suy ra từ trạng thái git chứ không từ event của công cụ: lệnh shell (sed, heredoc, python, git commit) không đi qua hook của editor, nên cuối mỗi lượt ACC đọc git trong workspace và các worktree của nó theo cửa sổ thời gian của phiên và ghi các file đó với số lần sửa 0. Khi phiên đang chạy, bảng nhận thêm dòng file qua luồng trực tiếp và chỉ tải lại một lần khi lượt kết thúc. Đường dẫn Kiro bắt đầu bằng `~/` được mở rộng. File khoá và file managed cũng được tách riêng ở mục Compliance.

- **Mở ở đâu:** Mục **Files touched** trong [chi tiết phiên](/sessions).
- **CLI / MCP:** `acc sessions show <id>` in danh sách file kèm nhãn `LOCKED` hoặc `managed`.
- **Cài đặt:** Không có.
- **Giới hạn:** Đường dẫn tính từ gốc repo. Bảng chỉ để xem, không có thao tác nào.

## Nội dung phiên

Mô tả: Prompt, câu trả lời, kết quả tool và diff được ACC lưu cùng phiên khi công tắc content của repo bật. Secret được che trước khi lưu. Không bao giờ lưu file `.env`, `~/.ssh`, `~/.aws`, token hay chi phí. Khi nội dung không có, trang hiện biểu ngữ giải thích (repo tắt ghi nội dung, nội dung đã quá hạn, hoặc phiên không có nội dung) và chỉ còn metadata.

- **Mở ở đâu:** Trong [chi tiết phiên](/sessions). Công tắc theo repo ở [Privacy](/settings/privacy).
- **CLI / MCP:** `acc content on|off [--workspace <id>]`, `acc content status [--json]`, `acc content purge [--workspace <id>] [--before <date>] [--yes]`.
- **Cài đặt:** Công tắc content theo repo. Chat chạy qua ACC (`acc run`, trang Agents) luôn được lưu dù công tắc tắt (xem [Agent và chat ACP](./agents.md)).
- **Giới hạn:** Giữ 30 ngày (`CONTENT_RETENTION_DAYS`). Tắt content chỉ ngừng ghi từ lúc đó, dữ liệu đã lưu xoá bằng `acc content purge`. `acc content purge` cần `--yes`.

## Threads

Mô tả: Mỗi cặp repo và nhánh là một mạch việc. Trang chia hai nhóm: **Open threads** (đang chạy, bị cắt ngang, xong một lượt) và **Ended threads**. Mỗi dòng có repo, nhánh (kèm spec nếu có), trạng thái, mục tiêu, việc tiếp theo, thời điểm cập nhật cùng công cụ, nút mở phiên cuối và nút làm tiếp (resume) để lấy prompt tiếp tục sang công cụ hoặc tài khoản khác.

- **Mở ở đâu:** [Threads](/threads), nút **Threads** ở trang [Sessions](/sessions).
- **CLI / MCP:** `acc handoff list`, `acc handoff show|copy [--workspace <id>] [--branch <name>]`. MCP: `resume_context`, `save_handoff` (xem [Handoff](./handoff.md)).
- **Cài đặt:** Không có.
- **Giới hạn:** Mạch chỉ xuất hiện sau lượt đầu của agent trong repo đã đăng ký.

## Tìm kiếm

Mô tả: Trang tìm một ô cho rule, skill, prompt, agent và workspace. Kết quả có chip theo loại (`All`, `Rules`, `Skills`, `Prompts`, `Agents`, `Workspaces`) kèm số lượng, từ khoá được tô sáng, mỗi dòng là link tới trang của mục đó. Từ khoá khớp một phần với id và mô tả, không phân biệt hoa thường, và được ghi vào `?q=`. Phím `/` đưa con trỏ vào ô tìm.

- **Mở ở đâu:** [Search](/search). Không có mục riêng trong menu: mở bằng link hoặc từ palette.
- **CLI / MCP:** MCP tool `search`. Tìm memory: `acc memory search`, MCP `memory_search`.
- **Cài đặt:** Không có.
- **Giới hạn:** Chỉ tìm theo văn bản id và mô tả, không tìm trong nội dung phiên. Các ô **Mode**, **Scope**, **Adapter** trong dòng **Refine** hiện chưa lọc kết quả.

## Command palette

Mô tả: Hộp tìm nhanh mở bằng `⌘K` hoặc `Ctrl+K` ở mọi trang (hoặc bấm ô tìm ở thanh trên). Nhóm kết quả: trang (Overview, Sessions, Threads, Workspaces, Drift, Rules, Skills, Health, Display, Machines), rule, skill, prompt, agent, workspace và phiên. Phím mũi tên di chuyển, `Enter` mở, `Esc` đóng.

- **Mở ở đâu:** Mọi trang của dashboard, phím `⌘K`. Trang [Search](/search) có nút **Open palette**.
- **CLI / MCP:** Không có.
- **Cài đặt:** Không có.
- **Giới hạn:** Palette chỉ liệt kê 5 phiên gần nhất. Workspace hiện kèm số drift hoặc `synced`.

## Cập nhật trực tiếp

Mô tả: Trang Sessions và chi tiết phiên tự cập nhật, có nhãn **Live**. Trang mở một luồng Server-Sent Events: trên chi tiết phiên, dòng mới, trạng thái và bộ đếm đẩy thẳng vào trang, trang chỉ tải lại một lần khi phiên kết thúc. Trên danh sách, mỗi thay đổi kích hoạt một lần làm mới có giới hạn tần suất. Khi tab bị ẩn, luồng đóng.

- **Mở ở đâu:** Nhãn **Live** ở [Sessions](/sessions) và trang chi tiết phiên.
- **CLI / MCP:** Không có.
- **Cài đặt:** Không có.
- **Giới hạn:** Luồng mất thì kết nối lại với độ trễ 1, 2, 4, 8 giây. Sau 4 lần lỗi liên tiếp, trang chuyển sang hỏi `/api/live` mỗi 2,5 giây và thử lại luồng sau 60 giây. Nhãn có bốn trạng thái: `off`, `live`, `reconnecting`, `polling`.

## Lệnh acc sessions

Mô tả: Các lệnh CLI để xem, nhập, nạp và dọn phiên. `acc sessions` liệt kê, `acc sessions show <id>` in một phiên. `acc sessions ingest` nạp ngay các event còn trong spool. `acc sessions import` đọc lịch sử chat mà agent tự giữ (chỉ đọc, file SQLite được copy trước) và tạo phiên đánh dấu `imported`; chạy lần hai không thêm gì. `acc sessions prune` xoá dữ liệu cũ. Nguồn nhập gồm Cursor IDE, Cursor CLI, Kiro IDE, Kiro CLI, Claude Code, Codex và Hermes Agent. Thứ tự setup lần đầu: [Lần đầu setup](./first-setup.md).

- **Mở ở đâu:** Không có.
- **CLI / MCP:** `acc sessions [--ws id] [--target t] [--since 7d] [--status s] [--no-rules] [--locked] [--limit n] [--json]`, `acc sessions show <id> [--json]`, `acc sessions ingest`, `acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since <date|30d>] [--dry-run] [--with-thinking] [--json] [--extract [--no-llm] [--llm-cap kiro=10,cursor=5]]`, `acc sessions prune [--all --yes]`, `acc sessions backfill-files [--session <id>] [--since <date|30d>] [--dry-run]`.
- **Cài đặt:** `--since` nhận `30m`, `12h`, `7d`, `2w` hoặc ngày ISO.
- **Giới hạn:** `acc sessions prune` xoá phiên, event, file, lệnh MCP và drift của agent cũ hơn 180 ngày, cùng nội dung quá hạn. `--all` xoá toàn bộ và bắt buộc `--yes`. Với phiên nhập, hạn 180 ngày tính từ lúc nhập.

## Mức dùng và thống kê

Description: Thời gian và token của agent đi đâu, tính từ các phiên ACC đã ghi. Có các thẻ số cho phiên, lượt, lần gọi tool (kèm tỉ lệ lỗi), lần sửa file và token. Bên dưới là biểu đồ cột theo ngày, rồi các bảng theo agent, theo repo và theo ngày (phiên, lượt, lần gọi tool, tỉ lệ lỗi, lần sửa, token, context cao nhất), tool dùng nhiều, tool chậm nhất (trung bình và lớn nhất của `duration_ms` ở các lần gọi có báo), file sửa nhiều nhất và tỉ lệ lượt của từng agent trong các phiên có nhiều hơn một agent. Mỗi bảng có nút **CSV**. Ô **Ngân sách token mỗi ngày** đặt một con số tuỳ chọn; thanh bên sẽ hiện token hôm nay so với số đó. Thanh bên còn có khung nhỏ **Hôm nay**: số lượt và token của từng công cụ đang bật. Token chỉ hiện khi công cụ có báo. Công cụ không gửi gì thì hiện **không báo**, không bao giờ là `0`. ACC không thấy gói hay hạn mức của nhà cung cấp, nên không có giới hạn gói ở đâu cả.

- **Mở ở đâu:** [Insights](/insights), mục **Thống kê** trong menu, hoặc khung **Hôm nay** ở thanh bên.
- **CLI / MCP:** Không có. Tải CSV là `/api/insights/csv?by=agent|repo|day|tool|slow|file` với cùng `range` (`today`, `7`, `30`, `90`) hoặc `from` và `to` (`YYYY-MM-DD`) như trang, chỉ nhận request cục bộ. `acc sessions show <id>` in token của một phiên.
- **Cài đặt:** Khoảng ngày nằm trong query string: `range=today|7|30|90` (mặc định 30 ngày) hoặc `from` và `to` (tối đa một năm, không quá hôm nay). Ngày là ngày lịch theo giờ máy. Ngân sách token mỗi ngày chỉ lưu trong trình duyệt này (khoá `localStorage` là `acc-usage-budget`). Công cụ đang tắt không có trong bảng theo agent; tổng vẫn tính phiên của chúng.
- **Giới hạn:** Phiên tính vào ngày hoạt động cuối, phiên rỗng (ghost) bị ẩn; phiên của subagent cộng lượt, lần gọi, lần sửa và token vào nhóm nhưng không đếm là một phiên. Token tính theo thời điểm của dòng usage, lưu trong bảng `session_usage` (mỗi lượt một dòng, hoặc một dòng cho cả phiên khi chỉ biết tổng). Bảng và một lần bù dữ liệu cho các phiên đã nhập được tạo khi mở database, nên không cần chạy lệnh nào. Hiện chỉ công cụ nào ghi token vào lịch sử chat mới có báo: Claude Code (theo từng API message) và Codex (tổng phiên), do `acc sessions import` đọc. Kiro, Cursor và Hermes không gửi, còn phiên ACP do ACC chạy báo cửa sổ context chứ không báo số token. Tỉ lệ theo agent cần lượt ghi rõ agent nào đã làm: khi chưa có, mỗi phiên tính là một agent và thẻ nói rõ điều đó. Xoá phiên (prune) cũng xoá các dòng usage của nó.

## Watchdog phiên

ACC kiểm tra phiên đang chạy hoặc chờ để phát hiện lượt bị kẹt, yêu cầu duyệt quá lâu, phiên con bị kẹt, lỗi lặp lại, lệnh bị guard chặn, chỉnh sửa qua lại, quá nhiều lần gọi tool, sửa file bị khoá hoặc ngoài phạm vi, context gần đầy và vượt ngân sách của team. Cảnh báo tự đóng khi điều kiện đã hết. Bằng chứng gồm ID sự kiện, số đếm và mã băm. Dùng `acc sessions alerts --open` để liệt kê cảnh báo đang mở. Thêm `--workspace <id>` để lọc theo workspace hoặc `--json` để xem bằng chứng.

Server ACC kiểm tra sau khi nạp sự kiện và theo lịch định kỳ. Khi server chưa chạy, dùng `acc sessions watch --interval 30s`. Nếu thiếu file cấu hình, ACC dùng ngưỡng mặc định. Đặt ngưỡng trong `<ACC_HOME>/watchdog.json`, ví dụ `{"stuckMinutes":15}`, hoặc đặt `enabled` thành `false` để tắt kiểm tra. `acc doctor` báo nếu cấu hình không hợp lệ. Khối `watchdog` của team có thể đặt ngưỡng riêng cho workspace và giới hạn `maxCost` hoặc `maxTokens`.

- **Mở ở đâu:** Chọn Needs attention trong Sessions để xem các cảnh báo đang mở. Mở phiên để xem bằng chứng và các sự kiện được tô sáng. Sơ đồ trực tiếp hiển thị các nhánh song song, việc đang chờ và yêu cầu phê duyệt. Dùng phím mũi tên và Enter hoặc chọn View as list. Các lượt chat và bước Spec Kit khi mở rộng cũng hiện sơ đồ liên quan. Chat turns and expanded Spec Kit steps show related workflows.
- **CLI / MCP:** `acc sessions alerts [--open] [--workspace <id>] [--json]`, `acc sessions watch [--interval 30s]`, `acc sessions actions [off|nudge|nudge-then-stop] [--workspace <id>] [--json]`.
- **Cài đặt:** Dùng `watchdog.json` hoặc file team đang áp dụng. Chọn hành động cho từng workspace bằng `acc sessions actions`.
- **Giới hạn:** Mỗi lần kiểm tra xét tối đa 500 sự kiện gần nhất của mỗi phiên đang chạy hoặc chờ.

### Hành động của watchdog

Mặc định watchdog chỉ đánh dấu phiên. Với từng workspace, bạn có thể cho phép nó tác động lên phiên có cảnh báo mà chính server ACC đang chạy (phiên con, chat phụ và chat mở từ trang Agents hoặc `acc run`). Chạy `acc sessions actions nudge --workspace <id>` để cho phép nhắc việc, hoặc `acc sessions actions nudge-then-stop --workspace <id>` để cho phép cả dừng phiên. Mặc định là `off`. Khi không có chế độ, lệnh liệt kê các workspace và chế độ của chúng.

- **Nhắc việc (nudge):** một tin nhắn cho mỗi cảnh báo, viết theo từng bộ phát hiện, ví dụ "Cùng một lệnh gọi tool đã lỗi 3 lần liên tiếp. Hãy dừng lại, giải thích lỗi ở đâu, rồi thử cách khác hoặc hỏi người dùng." Lượt đang chạy bị huỷ trước, vì tin nhắn không thể chen vào lượt đó. Cảnh báo đang chờ người (`stuck.waiting-approval`) hoặc chờ phiên con (`stuck.child-waiting`) và cảnh báo `info` không được nhắc. Mỗi phiên chỉ nhận một lời nhắc tại một thời điểm: cảnh báo khác của cùng phiên phải chờ đến khi lời nhắc trước đủ năm phút.
- **Dừng (stop):** chỉ với `nudge-then-stop`, và chỉ khi phiên đã được nhắc mà năm phút sau vẫn chưa kết thúc lượt nào. ACC dừng phiên cùng các phiên con với lý do `watchdog`. Cảnh báo đóng với `closed_by` là `action:stop`. Cảnh báo tự hết sau lời nhắc đóng với `action:nudge`.
- **Timeline:** mỗi lần nhắc hoặc dừng là một dòng Watchdog trong timeline của phiên, kèm mã bộ phát hiện. Dòng đánh dấu "chưa gửi được" nghĩa là tin nhắn không đi được, ví dụ lượt không kết thúc trong mười giây. Nội dung tin nhắn không lưu trong dòng này.
- **Không tác động:** phiên mà server không chạy, như chat Cursor IDE hay phiên terminal Claude Code, không bao giờ bị nhắc hay dừng. Hành động chỉ chạy khi server ACC đang chạy và khi `watchdog.json` không tắt watchdog.

## Chưa có

- Bộ lọc **Refine** (Mode, Scope, Adapter) ở trang Search: ô chọn có nhưng chưa lọc.
- Nút Nhắc và Dừng trên trang phiên. Hiện hành động của watchdog được bật bằng CLI.
