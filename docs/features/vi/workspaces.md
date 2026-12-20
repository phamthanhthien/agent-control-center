---
title: Workspace và mục lục repo
order: 3
icon: folder
summary: Đăng ký repo, xem trạng thái sync và drift, đặt rule, skill, công cụ riêng cho từng repo, tắt hoặc xoá repo.
---

# Workspace và mục lục repo

Một workspace là một git repo đã đăng ký với ACC. ACC lưu workspace trong bảng `workspaces` của `~/.acc/acc.db`, ghi rule vào repo bằng `acc sync`, và theo dõi hash của từng file đã ghi.

## Danh sách workspace

Mô tả: Bảng mọi repo đã đăng ký. Mỗi dòng có trạng thái (`Drift`, `Lỗi`, `Đang sync`, `Đã đồng bộ`, `Đã tắt`), id và đường dẫn repo, icon adapter đang bật (Cursor, Kiro, AGENTS.md, Claude Code, Codex), content mode, delivery, rules version, lần sync gần nhất và máy đã sync. Bấm vào dòng để mở trang workspace. Có ô tìm theo id, đường dẫn hoặc máy, chip lọc trạng thái (`All`, `Drifted`, `Synced`, `Disabled`), lọc theo adapter và sắp xếp (`Drifted first`, `Name`, `Last sync`). Mỗi dòng có nút **Sync**, nút tắt và nút xoá.

- **Mở ở đâu:** [Workspaces](/workspaces), menu **Workspaces**. Tab **All repos** là danh sách, tab **Drift** là danh sách file bị drift.
- **CLI / MCP:** `acc status [repo]` liệt kê trạng thái từng file ACC quản lý. `acc sync [repo]` sync một repo. Không có lệnh CLI liệt kê workspace kèm trạng thái; MCP có `find_repo` (xem mục Mục lục repo cho agent).
- **Cài đặt:** Danh sách adapter bật cho cả máy: [AI tools](/settings/ai-tools) (hoặc `acc target list|enable <id>|disable <id>`). Không đặt adapter riêng từng repo.
- **Giới hạn:** Nếu đường dẫn đã đăng ký không còn trên đĩa, dòng hiện `path not found` màu đỏ. Nút **Sync** đổi thành **Retry** khi lần sync trước lỗi và bị khoá khi repo đang sync.

## Thêm workspace

Mô tả: Hộp thoại **Add workspace** duyệt thư mục trên máy, chọn một git repo rồi đăng ký và sync ngay (giống `acc sync <repo>`). Chọn thư mục con trong repo thì ACC dùng thư mục gốc của repo. Workspace id là tên thư mục repo. Hộp thoại có các tuỳ chọn: **Adapters** (chỉ xem, đặt ở AI tools), **Tools** (công cụ trong `registry/tools`, cài đúng phiên bản đã ghim khi bật lần đầu vào `~/.acc/tools`), **Delivery** (`local`: file không vào git, `commit`: file dành để commit) và **Profile**. Bấm **Add and sync**. Kết quả báo số file đã ghi, số file bỏ qua vì git đang theo dõi và số lỗi.

- **Mở ở đâu:** Nút **Add workspace** ở [Workspaces](/workspaces). Link `/workspaces#add` mở sẵn hộp thoại (dùng trong onboarding).
- **CLI / MCP:** `acc sync <repo> [--tools codegraph,archify] [--skip-tools] [--dry-run]`. Repo mới trên terminal sẽ được hỏi chọn công cụ với giá trị mặc định của registry.
- **Cài đặt:** `delivery` (`local` là mặc định, `commit` để file vào git), `profile` (đặt trong `~/.acc/machine.yaml`, chỉ để hiển thị), công cụ mặc định trong `registry/tools/<id>.yaml`.
- **Giới hạn:** Chỉ duyệt và thêm được repo nằm trong thư mục home. Thư mục không nằm trong git repo bị từ chối. Mỗi thư mục chỉ liệt kê tối đa 500 mục con, muốn đi tiếp thì gõ đường dẫn. Từ chối khi id không hợp lệ (chỉ chữ, số, `.`, `-`, `_`), khi repo đã là workspace, hoặc khi id đã được repo khác dùng.

## Trang workspace

Mô tả: Trang của một repo. Đầu trang có ô chọn nhanh sang repo khác (giữ nguyên tab), trạng thái, đường dẫn, nhánh, delivery, content mode, thời điểm sync gần nhất, nút **Sync repo** và thẻ handoff gần nhất của repo (xem [Handoff](./handoff.md)). Dưới đó là bảy tab: **Rules**, **AI tools**, **Drift**, **Sessions**, **Memory**, **Context budget**, **Spec Kit**. Tab đang mở nằm trong `?tab=`, mặc định là `rules`.

- **Mở ở đâu:** Đường dẫn `/workspaces/<id>`. Bấm một dòng ở [Workspaces](/workspaces).
- **CLI / MCP:** `acc sync [repo]`, `acc status [repo]`, `acc restore [repo]`.
- **Cài đặt:** Không có.
- **Giới hạn:** Id không tồn tại trả trang 404. Tab **Drift**, **Sessions** và **Memory** hiện số lượng bên cạnh tên tab khi lớn hơn 0.

## Rule và skill theo từng repo

Mô tả: Tab **Rules** liệt kê rule và skill áp dụng cho repo. Mỗi dòng có cột **Global** (công tắc toàn cục ở Library), cột **This repo** với ba lựa chọn `Inherit`, `On`, `Off`, cột **Result** (bật hay tắt thật sự) và cột **Decided by**. Đầu tab hiện tổng số rule bật, tắt và số mục do repo này đặt, cùng trạng thái Spec Kit của repo. Bộ lọc `All`, `On here`, `Set by this repo`. Rule bị khoá (`Locked`) không tắt được. Rule của riêng repo (nhãn `repo rule`) chỉ hiện ở repo đó. Thay đổi được gom trong thanh chờ, bấm **Apply & sync** để lưu vào `acc.db` và sync, hoặc **Discard** để bỏ.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **Rules** (`?tab=rules`).
- **CLI / MCP:** `acc rule list [--workspace <id>]`, `acc rule on|off|inherit <id> [--workspace <id>]`, `acc skill list|on|off|inherit <id> [--workspace <id>]`. Các lệnh này lưu lựa chọn, sau đó chạy `acc sync <repo>` để áp dụng. Rule riêng của repo: `acc rules scan <workspace>` và `acc rules brief <workspace>`.
- **Cài đặt:** Công tắc toàn cục ở [Rules](/library/rules) và [Skills](/library/skills). `defaults.inject` trong `acc.config.yaml` không liên quan đến mục này.
- **Giới hạn:** Công tắc skill của Spec Kit chỉ ẩn bản sao của ACC và MCP, không xoá skill khỏi repo. Rule riêng của repo lưu ở `~/.acc/project/<workspace-id>/`, không nằm trong registry.

## Chế độ chỉ dùng project

Mô tả: Một công tắc ở đầu trang workspace. Khi bật, agent trong repo này chỉ nhận rule, skill và memory của chính repo, không nhận bản global của bạn. Dùng cho repo có chuẩn riêng, ví dụ repo của công ty. Global gồm rule, skill, prompt trong registry và các memory có scope `global`. Không bị ảnh hưởng: rule riêng của repo (`~/.acc/project/<id>/`), skill Spec Kit và tool đã chọn cho repo, rule bị khóa như rule bootstrap, và chính MCP server của ACC. Bộ chọn **Giữ lại các mục global này** liệt kê rule, skill, prompt global và memory global đã ghim mà bạn có thể giữ, ví dụ rule về commit. Bật hoặc tắt chế độ, hay đổi các mục được giữ, đều mở một hộp thoại cho xem trước bản sync chạy thử: số token ước tính của từng agent trước và sau, và các file mà mỗi agent sẽ mất hoặc nhận lại. Chưa ghi gì cho đến khi bạn bấm nút xác nhận, nút này lưu cài đặt rồi chạy sync. Sync chỉ xoá file do ACC ghi và chưa ai sửa; file đã sửa tay được giữ lại và báo là đã giữ. Tắt chế độ sẽ ghi lại đúng các file cũ. Khi chế độ bật, dòng workspace và phần đầu trang có thẻ **chỉ project**, tab **Rules** đánh dấu các dòng global là ẩn hoặc được giữ, và tab **Ngân sách context** tính không có các mục global. Các tool MCP `get_rules`, `get_skill`, `search`, `list_prompts`, `get_prompt` và resources chỉ trả mục của project và mục được giữ. Memory trong khối đầu phiên, `memory_search` và `resume_context` chỉ lấy memory của repo này cộng các memory global được giữ, và `memory_save` lưu memory ở scope repo dù agent xin scope global.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → công tắc **Chế độ chỉ dùng project** dưới đường dẫn (ở mọi tab).
- **CLI / MCP:** `acc workspace set <id> --project-only on|off [--keep <mục,...>] [--yes]`. Không có cờ thì in cài đặt hiện tại. `--keep` nhận `rule:<id>`, `skill:<id>`, `prompt:<id>`, `memory:<id>` hoặc một tên trần khớp với rule, skill hay prompt. Lệnh in cùng bản xem trước như hộp thoại và hỏi trước khi sync (`--yes` bỏ câu hỏi).
- **Cài đặt:** Lưu trong `acc.db`: hai cột `project_only` và `project_keep` của bảng `workspaces`. Mặc định tắt cho mọi workspace cho tới khi bạn bật.
- **Giới hạn:** Chế độ này không đổi tool bạn đã bật cho repo, các MCP server trong file MCP, hay file do bạn tự viết. MCP server liệt kê resources và prompts một lần khi khởi động, nên hãy khởi động lại agent để làm mới danh sách đó; các tool thì trả theo cài đặt mới ngay. Với `delivery: commit`, file bị xoá khỏi repo như mọi file ACC quản lý, nên hãy kiểm tra git đang theo dõi gì trước.

## Tab AI tools

Mô tả: Bảng năm adapter (Cursor, Kiro, AGENTS.md, Claude Code, Codex): adapter đang bật hay tắt, file mà adapter ghi ra, và tình trạng hook của repo (`Reporting` khi hook đang gửi dữ liệu, `Silent` khi hook đã cài nhưng không có báo cáo, `Not installed`). Bật hoặc tắt adapter cho mọi repo ở Settings → AI tools.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **AI tools** (`?tab=tools`).
- **CLI / MCP:** `acc target list|enable <id>|disable <id>`, `acc hooks status [--json]` (xem [Hook và ingest](./hooks.md)).
- **Cài đặt:** [AI tools](/settings/ai-tools).
- **Giới hạn:** Trang này chỉ xem. Muốn đổi adapter phải sang Settings, và thay đổi áp dụng cho cả máy.

## Ngân sách context

Mô tả: Tab **Context budget** cho biết ACC đưa bao nhiêu token vào context của từng agent đang bật ở repo này. Nó đo những gì một lần sync sẽ ghi (chạy thử cùng bộ lập kế hoạch), theo từng adapter. Mỗi agent có một thanh chia thành năm phần: rule luôn bật, mô tả skill và rule (agent chỉ nạp tên và mô tả cho đến khi dùng mục đó), mô tả tool MCP (danh sách tool thật của server ACC cộng một con số ước lượng cố định cho mỗi server khác trong file MCP), khối trí nhớ đầu phiên và khối handoff. Thanh chạm 80% giới hạn thì chuyển sang cảnh báo, vượt thì chuyển sang đỏ; trạng thái cũng được ghi bằng chữ. Có một dòng cảnh báo khi một phần hay tổng vượt giới hạn, hoặc khi một bundle (registry, một nguồn Spec Kit hay một công cụ) đưa cho agent hơn 10 skill. **Heaviest items** liệt kê 10 mục nặng nhất của agent bạn chọn: tên, loại, token và lần dùng cuối. Bộ lọc **Never used** giữ rule và skill đã nạp từ 14 ngày trở lên mà không ghi nhận lần dùng nào. **Load on demand** làm ACC không ghi file của rule hoặc skill đó ở repo này nữa; agent lấy nội dung qua `get_rules` hoặc `get_skill` trên MCP. **Disable for this workspace** tắt mục đó cho repo. Cả hai thao tác mở hộp thoại xem trước: token từng agent trước và sau, và các file mà lần sync sẽ gỡ. Chưa có gì được ghi cho đến khi bạn bấm **Apply and sync**. Mục nạp theo yêu cầu được liệt kê dưới bảng, kèm nút ghi lại file. Kết quả được lưu theo workspace và tính lại sau khi sync, đổi công tắc, đổi giới hạn, đổi trí nhớ hoặc registry (hay bấm **Recompute**). Mỗi ngày lưu một tổng cho mỗi workspace và agent để vẽ xu hướng.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **Context budget** (`?tab=budget`). Bảng ở [Overview](/) có cột **Context** là tổng của agent nặng nhất, đọc từ bộ nhớ đệm.
- **CLI / MCP:** `acc budget [workspace]`, `acc budget on-demand|restore|disable <rule|skill> <id>`, `acc budget thresholds` (xem [CLI](./cli.md)). MCP `get_rules` trả đủ nội dung của rule nạp theo yêu cầu.
- **Cài đặt:** Giới hạn nằm ở [Insights › Budget](/insights/budget). Bộ ước lượng là heuristic sai lệch khoảng 25%, không phải tokenizer thật.
- **Giới hạn:** Con số dùng để so sánh các mục, không phải hoá đơn. Rule bị khoá (rule bootstrap) không chuyển hay tắt được. Skill chỉ được tính ở content mode `files` (ở `hybrid` skill được phục vụ qua MCP). **Never used** cần bật telemetry: một lần gọi `get_rules` tính là dùng mọi rule nó liệt kê, nên chỉ chính xác với skill. Tổng ở Overview chỉ hiện sau khi ngân sách đã được tính một lần (dashboard tính ngầm, từng workspace một).

## Công cụ của workspace

Mô tả: Thẻ **Workspace tools** nằm cuối tab **AI tools**. Nó liệt kê công cụ trong `registry/tools` (ví dụ CodeGraph, Archify, Spec Kit, Figma MCP) kèm phiên bản ghim, phiên bản đã cài và trạng thái bật cho repo. Tick hoặc bỏ tick rồi bấm **Save and sync**. Tắt công cụ gỡ MCP entry, skill và link của nó khỏi repo. Khi tắt công cụ có dữ liệu trong repo thì có thêm ô để xoá luôn dữ liệu (với CodeGraph là `.acc/codegraph`).

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **AI tools** → thẻ **Workspace tools**.
- **CLI / MCP:** `acc tools list [--workspace <id>]`, `acc tools install <id>`, `acc tools enable <id...> --workspace <id>`, `acc tools disable <id...> --workspace <id> [--delete-data] [--yes]`, `acc sync [repo] --tools a,b`, `acc sync [repo] --skip-tools`. Công cụ đánh dấu `gateway: true` đi qua MCP tool `acc_search_tool` và `acc_call_tool`.
- **Cài đặt:** `registry/tools/<id>.yaml` (phiên bản ghim, cách cài, telemetry). Công cụ cài vào `<ACC_HOME>/tools/<id>/` (mặc định `~/.acc/tools`).
- **Giới hạn:** ACC không bao giờ chạy script cài đặt: Spec Kit cần `uv` do bạn tự cài. `acc doctor` báo công cụ thiếu hoặc khác phiên bản ghim.

## Drift

Mô tả: Drift là file ACC đã ghi nhưng nội dung hiện tại khác hash đã lưu (thường do sửa tay). Tab **Drift** của một repo liệt kê từng file với hash `expected` và `actual` (7 ký tự đầu) và nút **Restore all**. Trang [Workspaces](/workspaces) có tab **Drift** gộp mọi repo: chọn một file để xem chi tiết, có nút **Restore from source** cho repo đó và **Restore all N** cho tất cả. ACC chỉ lưu hash chứ không lưu nội dung file, nên không có diff từng dòng. File critical như bootstrap rule được khôi phục khi session bắt đầu. File mà git đã theo dõi thì ACC bỏ qua (`tracked-skipped`), không tính là drift.

- **Mở ở đâu:** [Workspaces](/workspaces) tab **Drift** (`#drift`), hoặc `/workspaces/<id>?tab=drift`. Số drift mở cũng hiện ở [Overview](/).
- **CLI / MCP:** `acc status [repo]`, `acc restore [repo]` (chạy lại sync để ghi đè), `acc sync [repo] --dry-run`, `acc doctor`.
- **Cài đặt:** `defaults.link: copy` buộc ghi bản copy thay vì symlink. Quy tắc `line-endings`: hash tính sau khi đổi CRLF sang LF.
- **Giới hạn:** Các nút **Copy diff**, **Open file** và **Contribute as PR** là nút `soon`, chưa dùng được. Sync và restore trên web chỉ nhận yêu cầu tới `127.0.0.1`. Với bản link, file được thay bằng link chỉ khi nó chưa bị sửa tay; file sửa tay được báo `kept-modified` và để nguyên.

## Tab Sessions của repo

Mô tả: Bảng tối đa 20 phiên gần nhất của repo: công cụ và tiêu đề, thời điểm bắt đầu, nguồn rule, số lệnh gọi, số file và trạng thái. Có link tới trang chi tiết từng phiên và link **All sessions for this repo**.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **Sessions** (`?tab=sessions`). Link xem tất cả mở `/sessions?repo=<id>`.
- **CLI / MCP:** `acc sessions --ws <id>` (xem [Phiên làm việc](./sessions.md)).
- **Cài đặt:** Không có.
- **Giới hạn:** Chỉ hiện 20 phiên.

## Tab Memory của repo

Mô tả: Gói các thiết lập trí nhớ của repo: hồ sơ repo (`profile`, sửa tay tối đa 500 byte), hai công tắc (bật memory và `inject`), bảng memory gần đây của repo kèm số memory cần review, đồ thị quan hệ và link mở toàn bộ ở trang Memory. Chi tiết nằm ở tài liệu Memory.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **Memory** (`?tab=memory`). Trang đầy đủ ở [Memory](/memory).
- **CLI / MCP:** `acc memory help` liệt kê lệnh, ví dụ `acc memory profile`, `acc memory on|off`. MCP: `memory_search`, `memory_save`, `memory_forget`.
- **Cài đặt:** `acc handoff inject on|off --workspace <id>` và công tắc memory theo repo thắng giá trị `defaults.inject` trong `acc.config.yaml`.
- **Giới hạn:** Tab chỉ tải dữ liệu khi được mở.

## Tab Spec Kit

Mô tả: Liệt kê feature Spec Kit tìm thấy trong repo: id, giai đoạn (stage), thanh tiến độ task (số task xong trên tổng), agent được gán hoặc agent của phiên liên kết gần nhất, nhãn `clarify skipped` khi spec đi qua bước clarify mà `spec.md` không có mục Clarifications. Mỗi feature có link **Flow** và link xem các phiên của feature, kèm tối đa 5 phiên liên kết.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **Spec Kit** (`?tab=speckit`). Nếu repo chưa cài Spec Kit, tab Rules hiện lệnh cài.
- **CLI / MCP:** `acc speckit status [repo] [--all]`, `acc speckit install [repo]`, `acc workflow status [workspace] [--json]`. MCP: `get_workflow`.
- **Cài đặt:** Bật công cụ Spec Kit cho repo ở thẻ **Workspace tools** (mặc định tắt). Luồng làm việc: [Spec Kit defaults](/library/speckit/defaults).
- **Giới hạn:** Không có feature nào thì tab báo `No Spec Kit features found in this repo.`. `acc speckit install` cần `uv`.

## Tắt và bật lại workspace

Mô tả: Tắt một workspace thì `acc sync` bỏ qua nó (hook re-sync tự động bỏ qua im lặng), file đã ghi vẫn nằm trong repo. Dòng của repo bị tắt có nút **Enable** để bật lại, trạng thái hiện `Disabled`.

- **Mở ở đâu:** Nút dừng (icon vuông) ở cột thao tác của [Workspaces](/workspaces); nút **Enable** khi repo đang tắt.
- **CLI / MCP:** `acc workspace disable <id>`, `acc workspace enable <id>`.
- **Cài đặt:** Không có.
- **Giới hạn:** `acc sync <repo>` chạy tay trên repo bị tắt có thông báo `the workspace is disabled` khi dùng `--if-registered`.

## Xoá và khôi phục workspace

Mô tả: Xoá workspace gỡ các file ACC đã ghi vào repo (file bạn sửa tay được giữ lại và báo `kept-modified`), gỡ repo khỏi các file hook, rồi ẩn phiên, memory và lịch sử của repo. Dữ liệu bị xoá hẳn sau 30 ngày (`TRASH_DAYS`). Trước hạn đó có thể khôi phục, sau đó chạy `acc sync <repo>` để ghi lại file. Xoá luôn có hộp xác nhận.

- **Mở ở đâu:** Nút thùng rác ở cột thao tác của [Workspaces](/workspaces). Web không có nút khôi phục.
- **CLI / MCP:** `acc workspace delete <id> [--yes]` (thiếu `--yes` chỉ in cảnh báo), `acc workspace deleted` (liệt kê, kèm ngày xoá hẳn), `acc workspace undelete <id>`.
- **Cài đặt:** Không có.
- **Giới hạn:** 30 ngày, cố định trong code. Khôi phục chỉ có bằng CLI. Repo không còn trên đĩa vẫn xoá được, khi đó không có gì để dọn trên đĩa.

## Gộp workspace

Mô tả: Repo đã di chuyển hoặc clone lại sẽ hiện hai lần: dòng cũ báo "path not found" và giữ toàn bộ kiến thức lẫn lịch sử, dòng mới gần như trống. **Merge into...** chuyển dữ liệu của workspace cũ sang workspace mới. Hộp thoại hỏi workspace đích (gợi ý trước workspace cùng tên repo hoặc cùng git remote), rồi liệt kê các nhóm dữ liệu kèm số dòng, mặc định đều được tick: **Memories** (memory của repo và cài đặt memory), **Profile và content** (hồ sơ dự án, công tắc content), **Handoffs**, **Sessions** (kèm event, file và content), **Lịch sử drift**, **Lịch sử sync và MCP**, **Rules, skills và tools** (công tắc và lựa chọn tool), **Spec Kit** (feature và lựa chọn flow). Chỗ nào hai workspace đều đã có cùng một cài đặt thì bạn chọn bên nào được giữ (mặc định là bên đích). Sau đó có thể tắt workspace cũ (mặc định) hoặc xóa nó (có hộp xác nhận, rồi vào thùng rác 30 ngày). Bước cuối nêu tên bản sao lưu database được tạo trước. Kết quả cho biết đã chuyển gì và đường dẫn bản sao lưu. Đường dẫn tuyệt đối đã lưu mà bắt đầu bằng thư mục cũ (thư mục session, file, đường dẫn drift) được viết lại sang thư mục mới. Memory mà hai bên đã có thì không nhân đôi: bản mạnh hơn được giữ, bản kia thành `superseded` trỏ về nó, kèm một version `merge`; memory đang pending vẫn pending. Chạy gộp lần nữa không chuyển thêm gì. Mọi thay đổi nằm trong một transaction nên lỗi giữa chừng không để lại gì.

- **Mở ở đâu:** Nút **Merge into...** (icon mũi tên) ở cột thao tác của [Workspaces](/workspaces). Nút được làm nổi ở dòng có đường dẫn không còn tồn tại.

L?a ch?n t?i ???c g?p c?ng rules, skills v? tools: khi hai workspace c? l?a ch?n cho c?ng m?t m?c, gi? l?a ch?n c?a workspace ??ch. Snapshot v? cache ng?n s?ch l? d? li?u t?nh to?n, kh?ng ???c g?p; cache c?a ??ch b? x?a ?? t?nh l?i ng?n s?ch. Kết quả ghép với home (workspace_homes) của workspace cũ đi theo nhóm switches; workspace đích giữ kết quả của mình nếu đã có.

- **CLI / MCP:** `acc workspace merge <from> <to> [--only memories,profile,handoffs,sessions,drift,history,switches,speckit] [--dry-run] [--json] [--use-source <conflicts>] [--keep-source] [--remove-source --yes]`. `--dry-run` in kế hoạch (số lượng, xung đột, phần ở lại) và không đổi gì.
- **Cài đặt:** Không có. Bản sao lưu nằm ở `~/.acc/backup/acc.db.before-workspace-merge-<giờ>`.
- **Giới hạn:** Phần ở lại trên workspace cũ: hash file (`managed_files`), hook health, chỉ mục cài Spec Kit và đồ thị repo (entity và edge). Chúng mô tả file ở đường dẫn cũ và được dựng lại bởi `acc sync <repo mới>` và `acc rules scan <mới>`. Văn bản nằm trong chat đã lưu không bị viết lại. File handoff trong `~/.acc/handoff/` được tạo lại từ database. Không gộp một workspace vào chính nó.

## Home repo

Mô tả: Home repo là một thư mục (thường là repo git) có file `acc.home.yaml`, chứa rule, skill, prompt và role preset dùng chung cho một nhóm repo. ACC đọc nó như một lớp đặt trên registry đi kèm gói: mục của home có cùng id sẽ thay mục trong gói, trừ rule bị khoá (rule bootstrap và mọi rule `locked: true`), luôn giữ bản trong gói. Mục lấy từ home có đường dẫn nguồn dạng `home:<id home>/<đường dẫn>`. `acc home add` cho xem thư mục chứa gì và rule nào áp dụng ở mọi prompt (`alwaysApply`), rồi hỏi trước khi ghi thư mục vào `machine.yaml`. Bản này đọc thư mục cục bộ đúng như trên đĩa, kể cả phần chưa commit. Một URL git được clone nông (`--depth 1`) vào `<ACC_HOME>/home/<id>/`; `acc home pull` fetch nó, cho xem các commit mới và file thay đổi, rồi fast-forward sau khi bạn đồng ý, và `machine.yaml` ghi lại `url`, `ref` và `sha` (commit đã áp dụng lần cuối). ACC chạy `git` chỉ ở `acc home add` và `acc home pull`, không bao giờ commit hay push, còn `acc sync` và MCP server chỉ đọc file trong thư mục checkout nên vẫn chạy khi offline. Home không được chứa hook, MCP server hay định nghĩa tool: `registry/hooks`, `registry/mcp` và `registry/tools` làm `acc home add` từ chối thư mục và `acc lint` báo lỗi. ACC không bao giờ đi theo liên kết trỏ ra ngoài thư mục home.

Home còn chứa một **manifest workspace** cho mỗi repo trong `workspaces/<id>.yaml`: `id`, `match` (`remotes`, danh sách git remote viết kiểu nào cũng được, và `folder`, tên thư mục dùng khi không remote nào khớp), cùng các trường tuỳ chọn `group`, `profile`, `targets`, `tools`, `contentMode`, `rules` và `skills` (mỗi cái có hai danh sách id `on` và `off`) và `team`. `acc sync` tìm manifest của repo: nó chuẩn hoá mọi git remote của bản clone (`git@github.com:acme/shop.git`, `https://github.com/acme/shop` và `ssh://git@github.com/acme/shop.git` đều thành `github.com/acme/shop`) rồi tìm manifest có liệt kê một remote đó, trong mọi home đã thêm; không có remote nào khớp thì thử `match.folder` với tên thư mục. Nếu hai manifest cùng khớp, ACC không áp cái nào, `acc sync` in cảnh báo và `acc doctor` báo lỗi, cho đến khi bạn chọn một cái bằng `acc home attach`. Kết quả ghép được ghi theo từng workspace (`workspace_homes`), id workspace vẫn là tên thư mục, còn rule, skill, prompt và role preset của home, cùng rule trong `project/<id manifest>/`, được thêm vào registry của repo đó khi `acc sync` và trong MCP server.

Giá trị trong manifest là mặc định, không phải mệnh lệnh. Lựa chọn của bạn trên máy này luôn thắng: `profile` chỉ điền cho workspace chưa có profile, `tools` chỉ áp một lần cho workspace chưa lưu lựa chọn tool nào, còn công tắc `rules` và `skills` chỉ được ghi cho mục mà workspace này chưa có công tắc. `targets` thu hẹp các target được ghi cho repo (target mà máy không chọn vẫn không được ghi) và `contentMode` thay giá trị mặc định trong `acc.config.yaml` cho repo đó. `acc home status` liệt kê chỗ máy này khác manifest và `acc home reset` lấy lại giá trị của manifest.

Home cũng có thể chia sẻ trí nhớ: `memory/global.jsonl` và `memory/<id manifest>.jsonl`, mỗi dòng một memory. `acc home add` và `acc home pull` thêm các dòng mới thành memory đang hoạt động (nguồn `home`) trong workspace khớp manifest, và quên các memory mà dòng của chúng đã bị xoá; `acc home memory import` làm lại việc đó cho thư mục cục bộ bạn đã sửa. `acc home memory propose` ghi các memory đang hoạt động của chính bạn vào các file đó để bạn commit. Nó chỉ chạy khi `acc.home.yaml` đặt `memory.publish: confirmed`. Chi tiết ở [Memory](./memory.md).

Trên dashboard, [Settings → Homes](/settings/homes) liệt kê các home đã thêm và cho Thêm, Pull và Gỡ sau một hộp xác nhận. Trang một workspace có thêm dòng **Home** khi có home mô tả repo: nó cho biết home và manifest đã khớp, khớp theo cách nào (git remote, tên thư mục hay gắn thủ công) và những trường mà máy này khác manifest, kèm nút **Dùng giá trị của manifest** (giống `acc home reset`). Chi tiết ở [Settings](./settings.md).

- **Mở ở đâu:** [Settings → Homes](/settings/homes), và dòng **Home** ở đầu [trang workspace](/workspaces).
- **CLI / MCP:** `acc home add <path|git-url> [--ref <branch|tag>] [--yes]`, `acc home list [--json]`, `acc home pull [<id>] [--yes]`, `acc home remove <id> [--delete] [--yes]`, `acc home status [<workspace>] [--all] [--json]`, `acc home attach <workspace> <home> [--manifest <id>]`, `acc home detach <workspace>`, `acc home reset <workspace>`, `acc home init <dir> [--id <id>]`, `acc home memory propose [<id>] [--workspace <ws>] [--global]`, `acc home memory import [<id>]`. `acc sync` in manifest đã khớp. `acc lint` cũng kiểm tra từng home đã thêm cùng manifest của nó, và `acc doctor` báo repo khớp nhiều home.
- **Cài đặt:** Danh sách `homes:` trong `~/.acc/machine.yaml`, do `acc home add` ghi. Thư mục home có `acc.home.yaml` (`schemaVersion: 1`, `id`, và tuỳ chọn `title`, `groups`, `defaults` với `targets` và `tools` điền phần manifest bỏ trống, `memory.publish`) và `workspaces/*.yaml`.
- **Giới hạn:** Git không bao giờ hỏi mật khẩu: dùng SSH key hoặc git credential helper; URL có sẵn mật khẩu hay token bị từ chối. `acc home pull` để nguyên bản clone khi nó có sửa đổi cục bộ, khi lịch sử trên remote bị viết lại, hoặc khi commit mới có `registry/hooks`, `registry/mcp`, `registry/tools` hay `acc.home.yaml` hỏng hoặc đổi id. `acc home remove` không bao giờ xoá thư mục cục bộ; `--delete` chỉ xoá bản clone mà `acc home add` đã tạo trong `<ACC_HOME>/home/`. Rule của home không thể là `locked`, và manifest không thể tắt rule bị khoá. `acc home detach` bỏ kết quả ghép đã ghi, nhưng repo vẫn khớp theo remote hoặc thư mục thì lần `acc sync` sau ghi lại; kết quả chọn bằng `acc home attach` giữ nguyên cho đến khi detach. `acc home reset` ghi giá trị vào database và không chạy sync: hãy chạy `acc sync` sau đó. `targets` và `contentMode` được đọc từ manifest ở mỗi lần sync nên không được lưu, `reset` không có gì để khôi phục cho chúng. `team` và `group` chỉ được ghi nhận và hiển thị. `acc home init` không bao giờ ghi đè file.

## Mục lục repo cho agent

Mô tả: ACC dựng mục lục repo từ bảng `workspaces`, không lưu bản sao và không copy database CodeGraph. MCP tool `find_repo` trả danh sách repo đã đăng ký, mỗi repo có `id`, `path`, `disabled` và `codegraph` (`status`: `present`, `missing` hoặc `repo-missing`, cùng `indexPath` và `projectPath`). Agent lấy `projectPath` rồi gọi tool CodeGraph (`codegraph_search`, `codegraph_explore`, `codegraph_node`). Index được tìm ở `<path>/.codegraph/codegraph.db`, rồi `<path>/.acc/codegraph/codegraph.db`. Repo bị tắt vẫn có trong danh sách với `disabled: true`.

- **Mở ở đâu:** Không có trang web.
- **CLI / MCP:** MCP tool `find_repo` với tham số `query` (tuỳ chọn, lọc theo `id`, không phân biệt hoa thường, khớp một phần). Không có lệnh CLI riêng.
- **Cài đặt:** Dùng `ACC_HOME` để trỏ tới `acc.db` khác.
- **Giới hạn:** Tool không mở `codegraph.db`, không trả danh sách hàm hay symbol. Không có `acc.db` hoặc chưa có workspace thì trả `{ "repos": [] }`. Kết quả sắp theo `id`.

## Chưa có

- Trang web cho mục lục repo (chủ ý không làm).
- Tool `find_function`, `find_services` và skill cho mục lục repo (đã quyết định không làm).
- Diff từng dòng cho file bị drift, nút **Copy diff**, **Open file** và **Contribute as PR** (đang là nút `soon` trong trang Workspaces).
- Khôi phục workspace đã xoá trên web (chỉ có `acc workspace undelete`).

### Gateway

Trong thẻ Công cụ AI, xem trước thay đổi và ghim mục cần tải trực tiếp. Ngân sách ngữ cảnh so sánh tổng token khi tải trực tiếp với kế hoạch và hiển thị trung vị token truy xuất trong 14 ngày. Đặt `defaults.gateway: on` cho không gian mới. Quy tắc luôn bật vẫn được tải trực tiếp theo mặc định. Dùng `--yes` sau khi xem trước. Ghim máy chủ có thể ghi thông tin xác thực vào tệp cục bộ.

```sh
acc gateway status --workspace demo
acc gateway on --workspace demo --dry-run
acc gateway off --workspace demo
acc gateway pin skill review --workspace demo
acc gateway unpin skill review --workspace demo
acc gateway stubs off --workspace demo
```
