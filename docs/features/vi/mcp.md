---
title: MCP
order: 13
icon: plug
summary: Tham chiếu máy chủ MCP của ACC (acc mcp serve): từng tool, resource, prompt, gateway, cách chọn repo, nhật ký mcp_calls và cách ghi entry cho từng agent.
---

# MCP

ACC chạy một máy chủ MCP qua stdio (`acc mcp serve`, tên server `agent-control-center`, phiên bản khai báo `0.0.0`). Agent gọi nó để lấy rule, skill, prompt, handoff, memory và trạng thái Spec Kit. Mọi tool trả về một khối `text` chứa JSON. Mọi tool ghi một dòng vào `mcp_calls`. Trang này liệt kê 31 tool trong `packages/mcp/src/server.ts`, rồi resource, prompt, gateway, cách chọn repo và cách ghi cấu hình cho từng agent.

## `get_rules`

Mô tả: trả các rule áp dụng cho một file. Rule `always` không kèm nội dung (đã nằm trong file của repo). Kết quả: `{ rulesVersion, rules: [{ id, title, activation, project?, body? }] }`. `project` là id workspace của rule riêng repo. `body` chỉ có khi truyền `path` và rule không phải `always`. Rule mà workspace này nạp theo yêu cầu (xem [Workspaces](./workspaces.md)) luôn kèm đủ `body` và `loading: "on-demand"`, vì không có file nào chứa nó.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `path` | string, tùy chọn | Đường dẫn file sắp sửa. Rule `glob` khớp theo `globs`, rule `always` và `auto` luôn khớp, rule `manual` không khớp. Không truyền `path` thì trả mọi rule trừ `manual`, không kèm nội dung. |
| `tags` | string[], tùy chọn | Giữ rule có ít nhất một tag trùng. |
| `target` | string, tùy chọn | Chỉ rule áp dụng cho adapter này (`targets.include/exclude`). |

- **Mở ở đâu:** Không có. Rule `acc-bootstrap` dặn agent gọi tool này trước khi lên kế hoạch hay sửa code. Số lần gọi hiện ở trang chi tiết của rule và [Health](/settings/health).
- **CLI / MCP:** MCP `get_rules`, resource `acc://rules/<id>`. Gần nhất trên CLI: `acc rule list`.
- **Cài đặt:** công tắc rule (`acc rule on|off|inherit`) quyết định rule nào xuất hiện. `defaults.contentMode` (`files`, `hybrid`, `mcp-only`) quyết định rule nào nằm trong file và rule nào chỉ lấy qua MCP.
- **Giới hạn:** nội dung rule bị cắt ở 800 ký tự và thêm `…` (rule nạp theo yêu cầu không bị cắt). Chỉ rule đang bật cho repo của phiên mới được trả.

## `get_skill`

Mô tả: trả một skill theo id, đủ nội dung, hoặc tối đa 5 skill cùng lúc với `ids`. Kết quả khi dùng `id`: `{ rulesVersion, name, description, body, speckit? }`, hoặc `{ rulesVersion, error: "unknown skill <id>" }`. Kết quả khi dùng `ids`: `{ rulesVersion, skills: [...], notLoaded? }`. `skills` có một mục cho mỗi id theo thứ tự đã hỏi (id lặp bị bỏ), mỗi mục giống kết quả một skill nhưng không có `rulesVersion`, hoặc `{ id, error }` với skill không tồn tại. Id từ thứ sáu trở đi không được nạp và nằm trong `notLoaded`. `speckit` (`source`, `version`, `sourcePath`) có khi skill do Spec Kit cài trong repo.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `id` | string, tùy chọn | Tên skill (`name`). |
| `ids` | string[], tùy chọn | Tối đa 5 tên skill, nạp trong một lần gọi. Khi không rỗng thì `id` bị bỏ qua. Không có cái nào thì trả `{ error }`. |

- **Mở ở đâu:** Không có. Số lần gọi hiện ở trang chi tiết skill, mục MCP usage ([Skills](/library/skills)).
- **CLI / MCP:** MCP `get_skill`, `get_prompt`, resource `acc://skills/<tên>`. Muốn tìm id trước thì gọi `find_skill`. CLI: `acc skill list`.
- **Cài đặt:** công tắc skill (`acc skill on|off|inherit`).
- **Giới hạn:** skill Spec Kit được đọc từ file của repo lúc gọi, nên nâng cấp Spec Kit có hiệu lực ngay, không cần khởi động lại. Nếu file nguồn mất, `body` là `Source file <đường dẫn> is missing. Run acc sync.`

## `search`

Mô tả: đã bị loại bỏ dần, giữ thêm một bản phát hành; hãy dùng `find_skill`, `find_rule` hoặc `find_mcp`. Tool tìm trong rule, skill và prompt của registry bằng chỉ mục FTS. Kết quả: `{ hits: [{ id, kind, title, description, snippet }] }`, tối đa 20 dòng, khớp nhất xếp trước. `description` là mô tả trong front matter (rule không có thì lấy dòng đầu), cắt còn 200 ký tự, hoặc chuỗi rỗng. `snippet` là khoảng 30 từ văn bản thuần quanh chỗ khớp. Chỉ mục trong `acc.db` là chỉ mục `find_skill` dùng, và chỉ được dựng lại khi nội dung đổi. Vai trò agent không nằm trong tool này.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `query` | string, bắt buộc | Từ khóa. Dấu được bỏ qua và `đ` tính là `d`, cả ở câu hỏi lẫn văn bản được lập chỉ mục, nên `thiết kế`, `thiet ke` và `THIẾT KẾ` cho cùng kết quả. Sau đó chỉ lấy các từ gồm `a-z` và `0-9`, mỗi từ khớp theo tiền tố và phải khớp hết. Không còn từ nào thì trả `hits` rỗng. |
| `kind` | string, tùy chọn | `rule`, `skill` hoặc `prompt`. |

- **Mở ở đâu:** Không có. Giao diện có ô tìm riêng ở [Search](/search).
- **CLI / MCP:** MCP `search`.
- **Cài đặt:** không có.
- **Giới hạn:** tối đa 20 kết quả. Ký tự không phải chữ hoặc số bị bỏ khỏi câu hỏi (chữ CJK và chữ không phải Latin không tìm được). Snippet cắt từ văn bản đã lập chỉ mục nên `đ` hiện là `d`. Muốn đọc đầy đủ hãy gọi `get_skill`, `get_prompt` hoặc resource.

## `find_skill`

Mô tả: tìm một skill (hướng dẫn làm một loại việc: quy trình, framework, công cụ). Agent gọi nó trước khi bắt đầu loại việc chưa có skill nào được nạp, và trước khi kết luận không có skill. Kết quả: `{ hits: [{ id, kind: "skill", title, description, snippet, delivery, source }], hint? }`. Mỗi kết quả không có nội dung: nạp nó bằng `get_skill`. `description` cắt còn 200 ký tự. `snippet` là khoảng 30 từ quanh chỗ khớp. `delivery` là `native` khi skill là file trong repo của agent và `gateway` khi workspace này nạp nó theo yêu cầu. `source` là `registry`, `library` hoặc `speckit:<source>`. `hint` gợi ý cách thử tiếp khi không có kết quả.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `query` | string, tùy chọn | Từ khóa, khớp như `search` (bỏ dấu, khớp tiền tố, phải khớp hết các từ). Câu hỏi rỗng thì liệt kê skill theo tên. |
| `queries` | string[], tùy chọn | Thêm câu hỏi trong cùng lần gọi, tối đa 5 câu kể cả `query`. Kết quả được gộp và bỏ trùng. |
| `limit` | số nguyên 1 đến 20, tùy chọn | Số kết quả trả về. Mặc định 8. |

- **Mở ở đâu:** Không có. Rule `acc-bootstrap` nhắc tên các tool tìm khi gateway bật cho workspace.
- **CLI / MCP:** MCP `find_skill`, rồi `get_skill`. CLI: `acc skill list`.
- **Cài đặt:** công tắc skill và chế độ chỉ dùng project quyết định skill nào tìm được, giống `get_skill`.
- **Giới hạn:** chỉ mục giữ một bản nội dung cho mỗi workspace và chỉ được dựng lại khi registry, library, rule của project, `roles.yaml`, các công tắc, cài đặt chỉ dùng project hoặc lựa chọn nạp theo yêu cầu đổi. Chỉ tìm được chữ và số. Repo tắt ACC thì trả rỗng.

## `find_rule`

Mô tả: tìm một rule theo chủ đề khi agent chưa đụng tới file nào ("có rule nào về X không"). Kết quả: `{ hits: [{ id, kind: "rule", title, description, snippet, delivery, source }], hint? }`. Kết quả không có nội dung nên mỗi lần tìm tốn khoảng 60 token cho một kết quả: đọc rule của một file bằng `get_rules`, hoặc một rule bằng resource `acc://rules/<id>`. `source` là `registry`, `library` hoặc `project` (rule chỉ của repo này).

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `query` | string, tùy chọn | Từ khóa, khớp với tiêu đề, mô tả và nội dung. Câu hỏi rỗng thì liệt kê rule theo tiêu đề. |
| `queries` | string[], tùy chọn | Thêm câu hỏi, tối đa 5 câu kể cả `query`. |
| `limit` | số nguyên 1 đến 20, tùy chọn | Mặc định 8. |
| `path` | string, tùy chọn | Giữ rule áp dụng cho file này, khớp giống `get_rules` (rule `glob` theo `globs`, rule `always` và `auto` luôn khớp, rule `manual` không bao giờ). |

- **Mở ở đâu:** Không có. Xem [Library › Rules](/library/rules).
- **CLI / MCP:** MCP `find_rule`, rồi `get_rules`. CLI: `acc rule list`.
- **Cài đặt:** công tắc rule, chế độ chỉ dùng project và lựa chọn nạp theo yêu cầu (`delivery: gateway`).
- **Giới hạn:** `get_rules` vẫn là cửa vào theo đường dẫn. Rule chỉ tìm được khi đang bật cho repo.

## `find_agent`

Mô tả: tìm một vai trò agent, tức bộ cấu hình sẵn như planner, reviewer hay explorer, cho một việc con. Vai trò đến từ `registry/agents/*.md` cùng các lớp machine, team và workspace của `roles.yaml`. Nó không phải chương trình agent như `kiro` hay `claude`: `start_session` nhận những tên đó. Kết quả: `{ hits: [{ id, kind: "agent", title, description, snippet, delivery, source }], hint? }`. `delivery` là `native` khi `acc sync` ghi vai trò thành file agent của Claude Code trong workspace này, ngược lại là `gateway`. `source` là lớp đặt mô tả: `registry`, `team`, `machine` hoặc `workspace`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `query` | string, tùy chọn | Từ khóa, khớp với tên vai trò, loại vai trò và mô tả. Câu hỏi rỗng thì liệt kê vai trò theo tiêu đề. |
| `queries` | string[], tùy chọn | Thêm câu hỏi, tối đa 5 câu kể cả `query`. |
| `limit` | số nguyên 1 đến 20, tùy chọn | Mặc định 8. |

- **Mở ở đâu:** Không có. Xem [Agents](./agents.md).
- **CLI / MCP:** MCP `find_agent`, rồi `get_agent`. CLI: `acc agent` (xem [Agents](./agents.md)).
- **Cài đặt:** `roles.yaml` (`enabled: false` ẩn một vai trò).
- **Giới hạn:** nội dung hướng dẫn của vai trò không được tìm, chỉ tên, loại và mô tả. Vai trò đã tắt không được trả.

## `get_agent`

Mô tả: trả một vai trò agent theo id. Kết quả: `{ id, roleType, description, body, model, effort, tools, readonly, use }`, hoặc `{ error: "unknown agent <id>" }`. `body` là hướng dẫn của vai trò. `model` và `effort` là giá trị của chính vai trò (một tier như `strong`, một id model, hoặc `inherit`). `use` cho biết cách dùng vai trò từ chỗ này: `{ native: "<tên>" }` khi bên gọi là Claude Code và vai trò được ghi thành file agent của Claude Code trong workspace này, còn lại là `{ startSession: { agent, readonly, promptPrefix } }`. `agent` là chương trình đang gọi (`claude`, `kiro`, `cursor`, `codex`) và là `claude` khi không biết, `readonly` là cài đặt của vai trò, và `promptPrefix` là hướng dẫn của vai trò để đặt trước prompt của `start_session`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `id` | string, bắt buộc | Tên vai trò, như `find_agent` trả về. |

- **Mở ở đâu:** Không có. Xem [Agents](./agents.md).
- **CLI / MCP:** MCP `get_agent`, `start_session`. CLI: `acc agent show <tên>`.
- **Cài đặt:** `roles.yaml`. Workspace chọn dùng file agent của Claude Code bằng `export: claude-code: true`.
- **Giới hạn:** tool chỉ đọc, không khởi động gì. `use.native` chỉ có cho Claude Code. Repo tắt ACC thì trả `{ error: "ACC is off for this repo." }`.

## `list_prompts`

Mô tả: liệt kê prompt và skill đang bật. Kết quả: `{ prompts: [{ id, title, description, source? }] }`. `source` có dạng `speckit:<nguồn>` cho skill của Spec Kit. Không có tham số.

- **Mở ở đâu:** Không có. Xem [Library › Prompts](/library/prompts).
- **CLI / MCP:** MCP `list_prompts`, prompt MCP cùng id.
- **Cài đặt:** công tắc skill. Prompt không có công tắc.
- **Giới hạn:** danh sách trộn prompt (`registry/prompts/`) và skill, `title` của skill là tên skill.

## `get_prompt`

Mô tả: trả nội dung một prompt hoặc skill. Kết quả: `{ id, title, body }` hoặc `{ error: "unknown prompt <id>" }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `id` | string, bắt buộc | Id prompt, hoặc tên skill. |

- **Mở ở đâu:** Không có. Trang [Library › Prompts](/library/prompts) hiện tên lệnh cho từng agent. Codex không có MCP prompt nên dùng tool này.
- **CLI / MCP:** MCP `get_prompt`.
- **Cài đặt:** không có.
- **Giới hạn:** prompt được tìm trước, trùng id thì lấy prompt. Nội dung `{{tên}}` trả nguyên văn, ACC không thay giá trị.

## `sync_status`

Mô tả: các file ACC quản lý và số file lệch (drift) của mọi workspace đã đồng bộ trên máy này. Kết quả: `{ rulesVersion, workspaces: [{ id, managed, drift }] }`. Không có tham số.

- **Mở ở đâu:** Không có. Cùng dữ liệu hiện ở [Workspaces](/workspaces).
- **CLI / MCP:** MCP `sync_status`. CLI: `acc status [repo]`, `acc restore [repo]`.
- **Cài đặt:** không có.
- **Giới hạn:** liệt kê mọi workspace trong `acc.db`, không chỉ repo của phiên. Chưa có `acc.db` thì `workspaces` rỗng. File `tracked-skipped` không tính là drift. Khi ACC tắt cho repo, kết quả là `{ workspaces: [] }`.

## `get_workflow`

Mô tả: các bước làm việc chung và skill. Kết quả: `{ steps: ["plan", "implement", "review", "finalize"], skills: [{ id, description }] }`. Không có tham số.

- **Mở ở đâu:** Không có.
- **CLI / MCP:** MCP `get_workflow`.
- **Cài đặt:** không có.
- **Giới hạn:** danh sách bước cố định trong code. `skills` lấy từ toàn registry, không lọc theo công tắc của repo. Đây không phải flow Spec Kit của một spec, xem `workflow_status` và [Spec Kit](./speckit.md).

## `workflow_status`

Mô tả: giai đoạn Spec Kit của từng feature trong repo và feature mà nhánh git đang trỏ tới. Kết quả: `{ workspace, branch, current, features: [{ featureId, name, stage, tasksDone, tasksTotal, updatedAt }] }`. Không có tham số.

- **Mở ở đâu:** Không có. Cùng dữ liệu ở tab Spec Kit của một [Workspace](/workspaces).
- **CLI / MCP:** MCP `workflow_status`, CLI `acc workflow status [workspace] [--json]`.
- **Cài đặt:** không có.
- **Giới hạn:** `current` là feature có `featureId` bằng đoạn sau dấu `/` cuối của tên nhánh, ngoài ra là `null`. Chỉ đọc thư mục `specs/`. Khi ACC tắt cho repo, kết quả là `workspace: null, branch: null, current: null, features: []`. Lệnh `git` có thời hạn 2 giây.

## `resume_context`

Mô tả: handoff của repo và nhánh git hiện tại, gọi đầu phiên mới. Kết quả khi có: `{ found: true, summary, workspace, branch, status, updatedAt, handoff, since, resumePrompt }` cộng `profile` (hồ sơ dự án) và `memories` (tối đa 8, mỗi mục `id`, `type`, `text`, `status`, `repo?`, `source`, và `unconfirmed: true` kèm `label: "chưa xác nhận"` nếu chưa ai xác nhận). `since` cho biết từ lần agent ghi handoff gần nhất: tối đa 20 file sửa, tối đa 10 lệnh lỗi, số lượt. Khi không có: `{ found: false, reason }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `branch` | string, tùy chọn | Nhánh cần đọc, mặc định nhánh hiện tại. |
| `spec` | string, tùy chọn | Tách handoff theo spec. |

- **Mở ở đâu:** Không có. Handoff hiện ở trang phiên và workspace, xem [Handoff](./handoff.md).
- **CLI / MCP:** MCP `resume_context`. CLI: `acc handoff show|copy|list|write|clear|status`.
- **Cài đặt:** `acc handoff on|off [--workspace <id> | --all]`. Memory của repo bật hay tắt: `acc memory on|off`.
- **Giới hạn:** `reason` có thể là: ACC tắt cho repo, không có git repo, chưa có `acc.db` (chạy `acc init`), thư mục chưa đăng ký, không đoán được nhánh (truyền `branch`), handoff tắt, hoặc chưa có handoff cho nhánh. Trước khi đọc, tool nạp thêm sự kiện hook còn trong spool. Memory được ghi vào nhật ký recall với đường `resume_context`. Memory tắt cho repo thì không có `profile` và `memories`.

## `save_handoff`

Mô tả: lưu handoff cho phiên sau (có thể là tài khoản hoặc tool khác). Gọi khi xong việc hoặc khi người dùng nói "bàn giao" hay "handoff". Kết quả: `{ saved: true, workspace, branch, updatedAt }` hoặc `{ saved: false, reason }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `goal` | string, tùy chọn | Mục tiêu. |
| `done` | string, tùy chọn | Đã làm. |
| `decisions` | string, tùy chọn | Quyết định. |
| `next` | string, tùy chọn | Bước kế tiếp. |
| `notes` | string, tùy chọn | Ghi chú thêm. |

- **Mở ở đâu:** Không có. Xem kết quả ở [Handoff](./handoff.md).
- **CLI / MCP:** MCP `save_handoff`. CLI: `acc handoff write`.
- **Cài đặt:** `acc handoff on|off`.
- **Giới hạn:** mỗi trường được che thông tin nhạy cảm, cắt khoảng trắng và giới hạn 2000 ký tự, trường rỗng bị bỏ. Trường nào có trong lần gọi thì ghi đè trường đó, các trường khác giữ nguyên. Công cụ gọi được nhận từ tên client (`kiro`, `cursor`, `claude-code`, `codex`). Không có git repo, `acc.db`, hoặc handoff đang tắt thì `saved: false`.

## `memory_search`

Mô tả: tìm trong memory dài hạn (quyết định, cách sửa lỗi, quy ước, bài học từ các phiên ở mọi tool). Gọi khi gặp lỗi, trước quyết định kiến trúc, hoặc khi làm trong mã lạ. Kết quả: `{ memories: [{ id, type, scope, repo?, text, status, confidence, unconfirmed?, label?, pinned?, score, seenIn, source, sources }] }`. `sources` có tối đa 3 mục `{ method, tool?, at }`. Khi không dùng được: `{ memories: [], reason }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `query` | string, bắt buộc | Nội dung cần tìm. Rỗng thì trả `reason: Pass a query.` |
| `repo` | string, tùy chọn | Id workspace, mặc định repo của phiên. |
| `type` | `decision`, `fix`, `convention`, `lesson`, `fact` | Lọc theo loại. |
| `limit` | số nguyên | Mặc định 5, kẹp trong khoảng 1 đến 20. |
| `includePending` | boolean | Gồm cả memory chưa xác nhận (nhãn `chưa xác nhận`). |

- **Mở ở đâu:** Không có. Memory hiện ở [Memory](/memory).
- **CLI / MCP:** MCP `memory_search`. CLI: `acc memory search`.
- **Cài đặt:** mỗi repo có thể tắt memory và chọn chỉ trả memory đã xác nhận (`confirmed_only`). Xem `acc memory help`.
- **Giới hạn:** mặc định chỉ trả memory đã xác nhận. Tìm kết hợp BM25 và vector khi mô hình có trên đĩa và vector đã dựng, nếu không thì chỉ BM25. Memory tắt cho repo thì `reason: Memory is off for this repo.` Mỗi lần trả được ghi vào nhật ký recall với đường `mcp-search`.

## `memory_save`

Mô tả: lưu một câu tự đủ nghĩa vào memory dài hạn khi có quyết định hoặc vừa sửa xong lỗi khó. Kết quả: `{ saved: true, id, action, type, scope, status, conflict?, note? }` hoặc `{ saved: false, reason }`. Memory được lưu trạng thái `active` với nguồn `agent`. Câu trùng với memory đã có được gộp vào (`action`).

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `text` | string, bắt buộc | Một câu, tối đa 300 ký tự, không chứa bí mật. |
| `type` | `decision`, `fix`, `convention`, `lesson`, `fact` | Mặc định `fact`. |
| `scope` | `repo` hoặc `global` | Mặc định `repo` khi có repo, ngược lại `global`. |
| `entities` | string[] | Tối đa 10 mục được giữ. |

- **Mở ở đâu:** Không có. Xem và duyệt ở [Memory](/memory).
- **CLI / MCP:** MCP `memory_save`. CLI: `acc memory add`.
- **Cài đặt:** memory tắt cho repo thì không lưu.
- **Giới hạn:** văn bản rỗng hoặc dài quá 300 ký tự bị từ chối kèm lý do. Nếu mâu thuẫn với memory đang hoạt động thì kết quả có `conflict: true` và memory chờ người xác nhận. `scope: repo` mà không có repo thì thành `global`. Tool nhớ id các memory đã lưu trong kết nối này để `memory_forget` biết.

## `memory_forget`

Mô tả: quên một memory. Memory do chính kết nối này lưu thì bị quên ngay. Memory khác (kể cả dòng `[mem:<id>]` in lúc bắt đầu phiên hay kết quả `memory_search`) chỉ được đánh dấu để người xem lại. Kết quả: `{ forgotten: true, id }`, hoặc `{ forgotten: false, proposed: true, id, reason }`, hoặc `{ forgotten: false, reason }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `id` | string, bắt buộc | Id đầy đủ hoặc 12 ký tự đầu, chấp nhận tiền tố `mem:`. |

- **Mở ở đâu:** Không có. Đề xuất xóa hiện ở [Memory](/memory) để người duyệt.
- **CLI / MCP:** MCP `memory_forget`. CLI: `acc memory forget`.
- **Cài đặt:** không có.
- **Giới hạn:** không có id thì `reason: Pass the memory id.`, không tìm thấy thì `No memory <id>.` Quên là xóa mềm, bản ghi bị dọn sau 30 ngày. Danh sách "memory do kết nối này lưu" mất khi server dừng.

## `record_correction`

Mô tả: ghi lại việc người dùng sửa lỗi agent: agent đã làm gì, điều đúng là gì, và rule liên quan. Agent gọi tool này sau khi người dùng chạy prompt `correct` (xem mục Prompts bên dưới), hoặc tự gọi khi người dùng nói "không, sai vì ...". Văn bản được làm sạch như memory (bỏ khối `<private>`, che secret). Khi thiếu `ruleId` hoặc id không phải rule repo này có, ACC so khớp văn bản với nội dung các rule và trả về ba rule khớp nhất; rule tốt nhất có điểm từ 0.5 trở lên được lưu làm rule của correction. Điểm là tỉ lệ từ khoá của correction xuất hiện trong rule (0 đến 1). Kết quả: `{ recorded: true, id, ruleId?, matchedRules: [{ id, title, score }] }`, hoặc `{ recorded: false, reason }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `wrong` | string, bắt buộc | Agent đã làm gì, một câu, tối đa 300 ký tự. |
| `right` | string, bắt buộc | Điều đúng là gì, một câu, tối đa 300 ký tự. |
| `ruleId` | string, tùy chọn | Id của rule liên quan. |
| `paths` | string[], tùy chọn | File liên quan, tối đa 10. |

- **Mở ở đâu:** chưa có. `acc rules corrections` liệt kê chúng.
- **CLI / MCP:** MCP `record_correction`. CLI: `acc rules corrections`.
- **Cài đặt:** không có. Correction được lưu theo repo và, khi tool của client có phiên đang chạy trong repo, theo phiên đó. Được giữ bằng thời hạn của telemetry phiên (mặc định 180 ngày).
- **Giới hạn:** `wrong` hoặc `right` rỗng thì trả `recorded: false` kèm lý do. Mỗi lần gọi thêm một dòng, gọi hai lần thì lưu hai correction. Tool không chạy khi ACC tắt cho repo hoặc thiếu `acc.db` (`Run acc init`). Correction không khớp rule nào thì lưu không kèm rule.

## `run_command`
Mô tả: chạy một lệnh của repo (`dev`, `test`, `lint`, `typecheck`, `build`, lệnh của workspace như `web:test`, hoặc lệnh trong `.acc/run.json`) trong thư mục của phiên rồi trả về kết quả. Người dùng duyệt trước trên đúng thẻ duyệt của lệnh shell (**Allow once**, **Always allow in this session**, **Reject**); chưa duyệt thì chưa chạy. Kết quả khi đã chạy: `{ runId, command, status, exitCode, output, port?, url? }`, trong đó `status` là `passed`, `failed`, `stopped`, `timeout` hoặc `running`, còn `output` là 80 dòng cuối (đã che bí mật, tối đa 6000 ký tự). Dev server (lệnh có `port: true`) trả lời ngay với `status: running`. Kết quả khác: `{ status: "rejected" }`, `{ status: "not-answered" }` (không ai trả lời trong 5 phút, thẻ bị đóng), `{ error, available? }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `id` | string, bắt buộc | Id của lệnh. Id lạ trả về danh sách id trong `available`. |
| `wait` | boolean, tùy chọn | Đợi lệnh kết thúc (tối đa 2 phút). Mặc định `true`, với dev server là `false`. |

- **Mở ở đâu:** Thẻ duyệt và lần chạy hiện ở trang [Agents](/console), xem [Chạy lệnh](./agents.md).
- **CLI / MCP:** MCP `run_command`. Không có lệnh CLI.
- **Cài đặt:** Bật `experimental.acp`. Phiên truyền thư mục của nó qua `ACC_SESSION_CWD` và id qua `ACC_SESSION_ID` khi đưa MCP server của ACC cho agent. `.acc/run.json` thêm lệnh.
- **Giới hạn:** Chỉ dùng được trong phiên bắt đầu từ trang Agents (hoặc `acc run`) và còn mở; nơi khác trả về `error`. Phiên được tìm qua `ACC_SESSION_ID` (phiên ACC khởi động từ trước khi có biến này quay về tìm theo thư mục, nơi hai phiên đang mở cùng một thư mục dùng phiên mới nhất). "Always allow" chỉ nhớ trong kết nối MCP này. Lệnh kết thúc khi agent đóng kết nối.

## `read_run_output`

Mô tả: các dòng cuối của một lần chạy mà `run_command` đã bắt đầu trong phiên này, kèm trạng thái và mã thoát. Kết quả: `{ runId, command, status, exitCode, url?, lines }`, đã che bí mật. Lần chạy của phiên khác trả về `{ error }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `runId` | string, bắt buộc | `runId` mà `run_command` đã trả về. |
| `tail` | integer, tùy chọn | Số dòng, từ 1 đến 1000, mặc định 100. |

- **Mở ở đâu:** Cùng output đó hiện trong khối Run của phiên ở trang [Agents](/console).
- **CLI / MCP:** MCP `read_run_output`. Không có lệnh CLI.
- **Cài đặt:** không có.
- **Giới hạn:** Chỉ các lần chạy của phiên mà MCP server này thuộc về. Output lấy từ file log của lần chạy, nên dev server đang chạy vẫn đọc được.

## `start_session`

Mô tả: giao một việc con cho agent khác dưới dạng **phiên con** và trả id của nó ngay. Mỗi lần bắt đầu đều cần người dùng duyệt trước, trên một thẻ trong phiên cha (**Allow once**, **Always allow in this session**, **Reject**); chưa duyệt thì chưa có gì chạy. Phiên con nhận `prompt` làm tin nhắn đầu và tự làm việc. Với `role`, ACC gộp vai trò đó, kiểm tra vị trí của phiên gọi có được mở vai trò đó không, thêm thân vai trò vào đầu prompt, buộc `readonly` khi vai trò chỉ đọc, nhờ ACP chọn model của vai trò, và ghi `team_role` / `team_position` lên phiên con. Kết quả khi đã bắt đầu: `{ id, agent, depth, workspace, readonly, status, branch?, path?, role?, position?, model?, note }`. Khi CLI agent không có model đã chọn, `model` là `requested <id>, running <default>`. Kết quả khác: `{ status: "rejected" }`, `{ status: "not-answered" }` (không ai trả lời trong 5 phút, thẻ bị đóng), và `{ error }` cho yêu cầu không thể bắt đầu: agent hoặc vai trò không biết, prompt rỗng hoặc quá dài (hơn 8 000 ký tự), vai trò phiên gọi không được mở, team mode bật mà thiếu `role`, quá sâu, quá nhiều phiên con, quá nhiều agent, agent đang tắt, hoặc không có dashboard nào đang chạy.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `agent` | string, bắt buộc | Id agent làm việc: `kiro`, `cursor`, `claude`, `codex` hoặc `hermes`, khi đã bật ở Settings. |
| `prompt` | string, bắt buộc | Việc phiên con cần làm và cần báo lại điều gì. |
| `workspace` | `shared` hoặc `worktree`, tùy chọn | `shared` (mặc định) làm trong thư mục của phiên gọi; các phiên con được sửa file thì lần lượt ghi. `worktree` cho phiên con một git worktree riêng trên nhánh mới. |
| `readonly` | boolean, tùy chọn | `true` chỉ cho phiên con đọc và tìm kiếm; ACC từ chối mọi thứ khác mà không hiện thẻ. Mặc định `false`. Vai trò chỉ đọc buộc `true` dù tham số này là `false`. |
| `role` | string, tùy chọn | Id vai trò từ `list_team_roles` / `resolveRoles`. Bắt buộc khi workspace có `team_mode` là `on`. |

- **Mở ở đâu:** Thẻ duyệt, phiên con trong danh sách và thẻ của nó trong luồng hiện ở trang [Agents](/console), xem [Phiên con](./agents.md).
- **CLI / MCP:** MCP `start_session`. Không có lệnh CLI.
- **Cài đặt:** Bật `experimental.acp`. `experimental.acpMaxHosts` trong `machine.yaml` (Cài đặt → Hiển thị) giới hạn số agent chạy cùng lúc, mặc định 6. `team_mode` của workspace (`off` \| `on`) trong `acc.db`. Phiên truyền id của nó qua `ACC_SESSION_ID` khi đưa MCP server của ACC cho agent.
- **Giới hạn:** Chỉ dùng được trong phiên bắt đầu từ trang Agents của một dashboard đang chạy, không dùng trong `acc run`. Độ sâu quá 2, phiên con thứ tư đang chạy của một phiên, và số agent vượt mức đều bị từ chối trước khi mở thẻ. Khi team mode bật, phiên chính không có vai trò được coi là `chief`; director chỉ được mở specialist; specialist không mở ai. Dashboard kiểm tra lại khi bắt đầu phiên con và kiểm tra thẻ đã được cho phép đúng cho phiên đó. "Always allow" chỉ nhớ trong kết nối MCP này. Phiên con dừng cùng phiên cha, và tự dừng sau 15 phút rảnh.

## `list_team_roles`

Mô tả: các vai trò mà phiên gọi được mở thành phiên con, kèm vị trí, model đã gộp, effort và có chỉ đọc hay không. Kết quả: `{ position, teamMode, roles: [{ id, title, position, model, effort, readOnly, description }] }`. Phiên chính không có vai trò được coi là `chief` khi `teamMode` là `on`. Tham số `agent` tùy chọn chọn CLI để gộp bậc model (`claude` → bậc Claude Code, …).

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `agent` | string, tùy chọn | Id CLI agent dùng để gộp bậc model (`kiro`, `cursor`, `claude`, `codex`, …). |

- **Mở ở đâu:** Không. Danh sách dành cho agent gọi `start_session`.
- **CLI / MCP:** MCP `list_team_roles`. Không có lệnh CLI.
- **Cài đặt:** `team_mode` của workspace và các vai trò đã gộp cho workspace đó (registry, file team, `roles.yaml`).
- **Giới hạn:** Chỉ các vai trò vị trí của phiên gọi được mở. Vai trò không có vị trí bị bỏ. Chỉ dùng trong phiên bắt đầu từ trang Agents.

## `send_to_session`

Mô tả: gửi tin nhắn tiếp theo cho một phiên con đang sống mà agent gọi đã khởi động. Phiên con nhận nó làm tin nhắn kế tiếp, sau khi lượt đang chạy xong; phiên con đang bận trả về lỗi, nên hãy đọc kết quả của nó trước. Kết quả: `{ id, status: "sent", queued? }`, hoặc `{ error }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `id` | string, bắt buộc | Id của một phiên con, lấy từ `start_session` hoặc `list_child_sessions`. |
| `text` | string, bắt buộc | Tin nhắn, tối đa 8 000 ký tự. |

- **Mở ở đâu:** Tin nhắn hiện trong timeline của chính phiên con ở trang [Agents](/console).
- **CLI / MCP:** MCP `send_to_session`. Không có lệnh CLI.
- **Cài đặt:** không có.
- **Giới hạn:** Chỉ phiên con trực tiếp của phiên gọi, và chỉ khi phiên con còn sống; phiên con đã kết thúc trả về lỗi và kết quả của nó vẫn đọc được. Không có thẻ duyệt, vì người dùng đã duyệt phiên con rồi.

## `get_session_result`

Mô tả: kết quả của một phiên con mà agent gọi đã khởi động. Kết quả: `{ id, agent, status, done, depth, workspace, readonly, live, title, result, files, truncated?, worktree? }`. `status` là `queued` (chờ đến lượt ghi), `working`, `waiting_permission`, `idle` (lượt đã xong), `ended` hoặc `failed`; `done` đúng với ba trạng thái sau. `result` là tin nhắn cuối của agent trong phiên con, theo sau là phần tóm tắt `Changes:` các file nó đã sửa, tối đa 4 KB (4096 byte, tin nhắn bị cắt trước). `files` liệt kê các đường dẫn. Với phiên con `worktree` đã xong và có sửa file, `worktree` chứa `{ branch, path, baseRef, state, mergeSuggestion }`; gợi ý bảo agent xem diff và không tự gộp khi chưa hỏi người dùng.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `id` | string, bắt buộc | Id của một phiên con. |
| `wait_seconds` | number, tùy chọn | Chờ tối đa số giây này (0 đến 600, mặc định 0) cho phiên con xong lượt rồi mới trả lời. Khi phiên cha chờ, ACC ghi một sự kiện cục bộ để watchdog có thể cảnh báo nếu phiên con bị kẹt. |

- **Mở ở đâu:** Kết quả đó cũng hiện trên thẻ của phiên con trong luồng ở trang [Agents](/console).
- **CLI / MCP:** MCP `get_session_result`. Không có lệnh CLI.
- **Cài đặt:** không có.
- **Giới hạn:** Chỉ các phiên con trực tiếp của phiên gọi. Lời gọi có chờ giữ lời gọi công cụ của agent mở, nên chờ lâu có thể chạm giới hạn thời gian của chính agent.

## `list_child_sessions`

Mô tả: các phiên con mà agent gọi đã khởi động, cũ nhất trước. Kết quả: `{ children: [{ id, agent, status, depth, workspace, readonly, live, title }], limits: { depth, liveChildren } }`. Không có tham số.

- **Mở ở đâu:** Danh sách này cũng hiện thành dải **Phiên con** ở trang [Agents](/console).
- **CLI / MCP:** MCP `list_child_sessions`. Không có lệnh CLI.
- **Cài đặt:** không có.
- **Giới hạn:** Chỉ các phiên con của phiên gọi, không gồm con của chúng.

## `find_repo`

Mô tả: liệt kê các repo đã đăng ký trong ACC và nơi mỗi repo giữ chỉ mục CodeGraph. Tool chỉ trả danh mục repo, không trả hàm hay ký hiệu. Muốn tìm hàm, gọi tool CodeGraph với `projectPath` lấy từ đây. Kết quả: `{ repos: [{ id, path, disabled, codegraph: { status, indexPath, projectPath } }] }`, sắp theo `id`. `status` là `present`, `missing` hoặc `repo-missing`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `query` | string, tùy chọn | Lọc theo id repo, không phân biệt hoa thường, khớp một phần. |

- **Mở ở đâu:** Không có. Danh sách repo ở [Workspaces](/workspaces).
- **CLI / MCP:** MCP `find_repo`.
- **Cài đặt:** công cụ CodeGraph bật cho workspace ([Library › Tools](/library/tools)).
- **Giới hạn:** chỉ kiểm tra file tồn tại, không mở CodeGraph. Tìm chỉ mục ở `.codegraph/codegraph.db` trước, rồi `.acc/codegraph/codegraph.db`. Trả mọi workspace, không giới hạn theo repo của phiên. Chưa có `acc.db` thì `repos` rỗng.

## `generate_repo_rules`

Mô tả: gói tài liệu để agent soạn rule riêng cho một workspace: sự thật đã quét, tiêu đề constitution, rule riêng hiện có, mẫu rule và hướng dẫn viết. Agent ghi rule vào `<ACC_HOME>/project/<workspace>/*.md` (mặc định `~/.acc/project/<workspace>/`). Kết quả là bản brief, hoặc `{ error }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `workspace` | string, bắt buộc | Id workspace. |

- **Mở ở đâu:** Không có. Rule riêng hiện ở [Library › Rules](/library/rules), nhóm Repo rules.
- **CLI / MCP:** MCP `generate_repo_rules` và prompt MCP cùng tên. CLI: `acc rules scan <workspace> [--json]`, `acc rules brief <workspace>`.
- **Cài đặt:** `ACC_HOME` đổi thư mục `project/`.
- **Giới hạn:** lỗi `unknown workspace <id>` khi id không có trong `workspaces` của `acc.config.yaml`. Lỗi `has not been synced on this machine` khi repo chưa `acc sync` hoặc thư mục không còn. `acc rules brief` không kiểm tra danh sách `workspaces` của `acc.config.yaml` mà dùng workspace đã lưu trong `acc.db`. Tool không ghi file, agent mới là bên viết.

## `find_mcp`

Mô tả: tìm một tool của các server MCP mà ACC phục vụ cho repo này (ví dụ Figma). Từ khóa được khớp với tên server, tên tool, tiêu đề và mô tả trong catalog mà ACC giữ trong `acc.db`, bỏ qua dấu. Sau đó chạy tool tìm được bằng `call_tool`. Kết quả: `{ hits: [{ id, kind: "mcp", title, description, snippet, delivery: "gateway", source, server, tool, inputSchema, access, approval }], hint?, errors?: [{ source, error }] }`. `access` cho biết quyền read, write hoặc destructive. `approval` cho biết quyết định allow, ask hoặc deny cho workspace này.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `query` | string, tùy chọn | Từ cần khớp (mỗi từ là một tiền tố, `a-z`, `0-9`, bỏ qua dấu). Rỗng thì liệt kê tool. |
| `queries` | string[], tùy chọn | Tối đa 5 truy vấn nữa trong một lần gọi. Kết quả được gộp, không lặp. |
| `limit` | integer, tùy chọn | 1 đến 20, mặc định 8. |
| `server` | string, tùy chọn | Chỉ server này. Với `query` rỗng thì liệt kê tool của server đó. |

- **Mở ở đâu:** Không có. Công tắc gateway ở [Library › Tools](/library/tools).
- **CLI / MCP:** MCP `find_mcp`.
- **Cài đặt:** công cụ có `mcp.gateway: true` trong `registry/tools/<id>.yaml` và đang bật cho workspace.
- **Giới hạn:** một server được liệt kê một lần (khởi động, trả lời `tools/list` rồi giữ nóng), và tool của nó được lưu vào các bảng catalog `gateway_servers`, `gateway_tools` và `gateway_tools_fts`. Các lần tìm sau không khởi động gì. Danh sách được làm mới khi cũ hơn 24 giờ (chạy nền, danh sách đã lưu trả lời lần gọi hiện tại), khi cấu hình khởi động của server đổi, và khi server gửi thông báo `tools/list_changed`. Server lỗi giữ danh sách tốt gần nhất, lỗi nằm trong `errors`, và không được khởi động lại trong 30 giây. Không có workspace thì gateway rỗng. Kích thước trong catalog là số mà [ngân sách context](/workspaces) tính cho server đã liệt kê, thay cho ước lượng cố định.

## `call_tool`

Mô tả: chạy một tool tìm được bằng `find_mcp`, trên server mà ACC giữ nóng. Kết quả: `{ server, tool, isError, content }`, thêm `truncated: true` và `originalBytes` khi nội dung bị cắt. Lỗi kết nối hay lỗi gọi: `{ server, tool, error }`. Server không có hoặc đã tắt: `{ server, tool, refused: true, reason, approval: "deny", servers: [...] }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `server` | string, bắt buộc | Id công cụ (ví dụ `figma`). |
| `tool` | string, bắt buộc | Tên tool của server đó. |
| `args` | object, tùy chọn | Tham số của tool. |

- **Mở ở đâu:** Không có.
- **CLI / MCP:** MCP `call_tool`.
- **Cài đặt:** như `find_mcp`. `gateway.maxResultBytes` trong `<ACC_HOME>/machine.yaml` đổi giới hạn kích thước kết quả.
- **Giới hạn:** thời hạn 60 giây mỗi lần gọi. Văn bản kết quả bị cắt ở 24 KB theo mặc định; ảnh hay resource không vừa phần còn lại được thay bằng một dòng ghi chú. Lần gọi đang chạy khi server chết sẽ báo lỗi và không được lặp lại; lần gọi sau khởi động lại server. Gateway không phải đường vòng qua công tắc: server không bật cho workspace bị từ chối. Secret không nằm trong tham số của tool: tham chiếu `${secret:<name>}` trong cấu hình server được thay khi server khởi động, và giá trị secret từ 8 ký tự trở lên trong kết quả hiển thị là `[secret:<name>]`. Server hosted đăng nhập bằng OAuth (Figma) cần chạy `acc gateway login figma` một lần; trước đó `find_mcp` liệt kê server trong `errors` kèm lệnh này.

## `acc_search_tool`

Mô tả: tên cũ của `find_mcp`, giữ thêm một bản phát hành nhỏ. Nó đọc cùng catalog và trả về dạng cũ: `{ results: [{ server, tool, description, inputSchema }], servers, errors: [{ server, error }] }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `query` | string, bắt buộc | Tất cả các từ phải xuất hiện (mỗi từ là một tiền tố). Rỗng thì liệt kê hết. |

- **Mở ở đâu:** Không có. Công tắc gateway ở [Library › Tools](/library/tools).
- **CLI / MCP:** MCP `acc_search_tool`. Hãy dùng `find_mcp`.
- **Cài đặt:** như `find_mcp`.
- **Giới hạn:** tối đa 20 kết quả, không có tham số `limit`, `queries` hay `server`. Lỗi có dạng `{ server, error }`.

## `acc_call_tool`

Mô tả: tên cũ của `call_tool`, giữ thêm một bản phát hành nhỏ. Kết quả: `{ server, tool, isError, content }`. Lỗi kết nối hay lỗi gọi: `{ server, tool, error }`. Server không có hoặc đã tắt: `{ error: "Unknown or disabled gateway server: <id>", servers: [...] }`.

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `server` | string, bắt buộc | Id công cụ (ví dụ `figma`). |
| `tool` | string, bắt buộc | Tên tool của server đó. |
| `args` | object, tùy chọn | Tham số của tool. |

- **Mở ở đâu:** Không có.
- **CLI / MCP:** MCP `acc_call_tool`. Hãy dùng `call_tool`.
- **Cài đặt:** như `call_tool`.
- **Giới hạn:** như `call_tool`, kể cả giới hạn kích thước kết quả.

## `get_constitution`

Mô tả: mẫu constitution của Spec Kit. Kết quả: `{ path: "registry/speckit/preset/constitution-template.md", body }` hoặc `{ error: "constitution template is missing" }`. Không có tham số.

- **Mở ở đâu:** Không có. Xem trạng thái constitution của từng repo ở [Library › Preset](/library/speckit/preset).
- **CLI / MCP:** MCP `get_constitution`, resource `acc://constitution`.
- **Cài đặt:** không có.
- **Giới hạn:** trả mẫu của ACC, không phải constitution đã cài trong repo (`.specify/memory/constitution.md`).

## Resources

Mô tả: ACC công bố nội dung dạng resource `text/markdown`: `acc://rules/<id>` (nội dung `# <tiêu đề>` rồi thân rule), `acc://skills/<tên>` và `acc://constitution`. Danh sách resource lấy một lần lúc server khởi động.

- **Mở ở đâu:** Không có. Trong Cursor, mở Settings › MCP và bật **agent-control-center** để thấy tool và resource.
- **CLI / MCP:** MCP `resources/list`, `resources/read`.
- **Cài đặt:** `--workspace <id>` quyết định danh sách.
- **Giới hạn:** có `--workspace` thì liệt kê rule và skill đang bật của workspace đó. Không có thì chỉ liệt kê nội dung không gắn với repo (rule không phải rule riêng của repo, skill của ACC). Đọc một resource thì áp công tắc lúc đó. Đọc id không có trả `unknown rule <id>` hoặc `unknown skill <id>`.

## Prompts

Mô tả: ACC công bố prompt MCP: `generate_repo_rules` (tham số `workspace`, nội dung là JSON của bản brief) và mỗi prompt hay skill trong registry là một prompt cùng id, nội dung là JSON `{ id, title, body }`. Prompt `correct` là ngoại lệ: có tham số tùy chọn `note` và nội dung là văn bản thường, bảo agent nói lại lỗi rồi gọi `record_correction`. Claude Code hiện nó là `/mcp__agent-control-center__correct`. Lần `record_correction` kế tiếp trên cùng kết nối trong 10 phút được lưu với method `prompt`. Đây là chỗ agent có slash command (Cursor, Kiro, Claude Code). Codex không có MCP prompt.

- **Mở ở đâu:** [Library › Prompts](/library/prompts) có bảng tên lệnh từng agent.
- **CLI / MCP:** MCP `prompts/list`, `prompts/get`.
- **Cài đặt:** `--workspace <id>` như Resources.
- **Giới hạn:** danh sách lấy một lần lúc khởi động, thêm hay đổi prompt cần khởi động lại server. Tên lệnh mỗi agent hiện ra do agent quyết định.

## Gateway

Mô tả: công cụ có `mcp.gateway: true` (hiện là Figma MCP) không bị ghi vào file MCP của từng agent, vì danh sách tool của chúng quá dài. Agent tới chúng qua `find_mcp` và `call_tool` (tên cũ `acc_search_tool` và `acc_call_tool` vẫn dùng được thêm một bản phát hành nhỏ). ACC khởi động server ở lần dùng đầu (lệnh stdio của công cụ, hoặc URL HTTP) và giữ nóng cho các lần sau: tối đa 4 server cùng lúc, mỗi server đóng sau 5 phút không có lần gọi nào, và khi hết chỗ thì đóng server ít dùng gần đây nhất. Các tool server liệt kê được lưu trong catalog ở `acc.db`, nên một lần tìm không khởi động gì. Biến `privacy.env` của công cụ được truyền cho tiến trình đó. Server kết thúc cùng kết nối MCP.

- **Mở ở đâu:** [Library › Tools](/library/tools) cho biết công cụ nào đi qua gateway (`through the ACC gateway`) và workspace nào đang bật.
- **CLI / MCP:** MCP `find_mcp`, `call_tool` (tên cũ `acc_search_tool`, `acc_call_tool`). CLI: `acc tools enable|disable <id> --workspace <id>`.
- **Cài đặt:** `mcp.gateway` trong `registry/tools/<id>.yaml`. Công cụ `gateway: false` (CodeGraph) vẫn khai báo thẳng trong file MCP của từng agent.
- **Giới hạn:** chỉ công cụ đang bật cho workspace của phiên. Thời hạn 60 giây mỗi lần gọi và 20 giây để khởi động server. Mỗi kết nối agent có một pool riêng.

## Chọn repo và workspace

Mô tả: mỗi yêu cầu được gắn với một repo để áp công tắc rule, skill và memory đúng repo. Có hai cách. Cố định: `acc mcp serve --workspace <id>` ghim workspace cho cả tiến trình. Tự nhận: không có cờ thì mỗi yêu cầu lấy thư mục đầu tiên dạng `file://` mà client báo qua MCP roots (chờ tối đa 1,5 giây), không có thì lấy thư mục của tiến trình, rồi tìm thư mục gốc git. Repo chưa từng sync được đăng ký ngay (không ghi gì vào repo). Không có repo git thì chỉ có nội dung không gắn với repo. Repo đã xóa khỏi ACC thì agent không đăng ký lại, chỉ nhận phạm vi toàn cục. Repo tắt ACC (công tắc handoff) thì mọi tool trả rỗng.

- **Mở ở đâu:** Không có. Bật hay tắt ACC theo repo ở trang workspace.
- **CLI / MCP:** `acc mcp serve [--workspace <id>]`, `acc handoff on|off [--workspace <id> | --all]`.
- **Cài đặt:** `--workspace`. Công tắc rule và skill được đọc lại mỗi lần gọi nên đổi có hiệu lực ngay.
- **Giới hạn:** repo ở chế độ chỉ dùng project (xem [Chế độ chỉ dùng project](./workspaces.md#chế-độ-chỉ-dùng-project)) chỉ nhận rule, skill, prompt của chính nó cộng các mục global đã giữ, qua `get_rules`, `get_skill`, `search`, `list_prompts`, `get_prompt` và resources; tool memory dùng memory của repo cộng các mục đã giữ, và `memory_save` luôn lưu scope repo ở đó. Có `--workspace` thì ACC không kiểm tra công tắc tắt theo repo. Không có `--workspace`, repo tắt thì rule, prompt, skill rỗng, `sync_status` và `workflow_status` rỗng, `resume_context`, `save_handoff` và `memory_*` báo lý do. `get_workflow`, `get_constitution`, `find_repo`, `generate_repo_rules` không đổi theo công tắc này.

## Nhật ký mcp_calls

Mô tả: mỗi lần gọi tool của ACC được ghi một dòng vào bảng `mcp_calls` trong `~/.acc/acc.db`: tên tool, tên các tham số (không có giá trị), id rule, skill hoặc agent trong kết quả (cho `get_rules`, `get_skill`, `get_prompt`, `get_agent`, và các kết quả của `find_skill`, `find_rule`, `find_agent`; chỉ ba tool đầu được tính là dùng rule hay skill), tên và phiên bản client lấy từ `initialize`, workspace, thời gian chạy và thời điểm gọi. Dùng để đếm tool được gọi, ghép với phiên agent và hiện số lần dùng của skill.

- **Mở ở đâu:** [Health](/settings/health) (`MCP calls today`), trang chi tiết skill (MCP usage), và liên kết lệnh gọi với phiên ở [Sessions](/sessions).
- **CLI / MCP:** `acc sessions prune` xóa dữ liệu quá hạn, gồm `mcp_calls`. Không có tool MCP đọc nhật ký.
- **Cài đặt:** `recordCall` chỉ ghi khi công tắc telemetry bật (`acc telemetry on`, hoặc công tắc ở Privacy); tắt thì không ghi dòng nào. `ACC_HOME` đổi chỗ đặt `acc.db`.
- **Giới hạn:** chỉ metadata, không lưu nội dung câu hỏi hay kết quả. Chỉ ghi khi `acc.db` đã tồn tại (`acc init` tạo), không bao giờ làm lỗi tool. Giữ mặc định 180 ngày. Lệnh gọi lỗi trước khi trả kết quả thì không được ghi.

## Chạy server: acc mcp serve và acc mcp list

Mô tả: `acc mcp serve [--workspace <id>]` chạy server MCP qua stdio. Đây là lệnh mặc định khi gõ `acc mcp`. Server tìm gốc ACC (registry và `acc.config.yaml`) từ thư mục hiện tại, nếu không thấy thì dùng đường dẫn `acc init` đã lưu. `acc mcp list` in mỗi server trong `registry/mcp/servers.yaml` trên một dòng `<id> <lệnh hoặc url>`.

- **Mở ở đâu:** [Library › MCP servers](/library/mcp) hiện danh sách server của registry.
- **CLI / MCP:** `acc mcp serve [--workspace <id>]`, `acc mcp list`, `acc --registry <dir> mcp serve`.
- **Cài đặt:** `--registry <dir>`, `ACC_REGISTRY`, `ACC_ROOT`, `ACC_HOME`.
- **Giới hạn:** stdout dành cho giao thức MCP, lỗi khởi động ghi ra stderr. Lệnh con khác báo `Unknown mcp command` và thoát mã 1. Không có lệnh `acc mcp sync`: entry MCP được ghi bởi `acc init` và `acc sync`.

## Entry MCP cho từng agent

Mô tả: `acc sync` ghi một entry tên `agent-control-center` vào file MCP của repo và `acc init` (hoặc `acc sync --user`) ghi vào file cấp người dùng. ACC chỉ gộp đúng khóa này, giữ nguyên server và khóa khác. Agent chạy với PATH riêng, thường không có `acc`, nên ACC ghi đường dẫn tuyệt đối của node và `acc.js` đang chạy (tính trên máy ghi file, không ghi cứng trong registry).

| Agent | File của repo | File cấp người dùng |
| --- | --- | --- |
| Cursor | `.cursor/mcp.json` | `~/.cursor/mcp.json` |
| Kiro | `.kiro/settings/mcp.json` | `~/.kiro/settings/mcp.json` |
| Claude Code | `.mcp.json` | `~/.claude.json` |
| Codex | `.codex/config.toml` | `~/.codex/config.toml` |
| Hermes Agent | không có | `config.yaml` trong home của Hermes (`HERMES_HOME`, mặc định `~/.hermes`), khóa `mcp_servers` |

- **Mở ở đâu:** [Settings › AI tools](/settings/ai-tools) và [Library › MCP servers](/library/mcp). Trạng thái từng file hiện ở [Workspaces](/workspaces).
- **CLI / MCP:** `acc init`, `acc sync [repo]`, `acc sync --user`, `acc doctor`, `acc hooks install`.
- **Cài đặt:** `delivery` trong `acc.config.yaml` hoặc của workspace. `local` (mặc định) ghi `<node tuyệt đối> <acc.js tuyệt đối> mcp serve --workspace <id>` và loại file khỏi git qua `.git/info/exclude`. `commit` ghi `acc mcp serve --workspace <id>` (không có đường dẫn máy, cần `acc` trên PATH của agent). File MCP của repo đã được git theo dõi thì bị bỏ qua (`tracked-skipped`).
- **Giới hạn:** khi cả file repo và file người dùng định nghĩa `agent-control-center`, entry của repo thắng và dùng nguyên, không gộp từng trường. Hermes không có file theo repo, nên chỉ `acc init` và `acc sync --user` ghi, và chỉ khi adapter `hermes` bật và `config.yaml` đã có (chạy `hermes setup` trước). ACC đặt entry trong một khối có đánh dấu dưới `mcp_servers:`, giữ nguyên phần còn lại và comment, và in `manual` thay vì ghi khi `mcp_servers` không phải khối thường hoặc đã có entry `agent-control-center` do bạn viết. Hermes đọc rule từ `AGENTS.md` (bật adapter `agents-md`) và skill từ `~/.hermes/skills/`; ACC không ghi cả hai. Codex ghi khối giữa `# >>> agent-control-center` và `# <<< agent-control-center`. Khi đường dẫn cũ hỏng (nâng cấp node, đổi chỗ cài), `acc doctor` báo và chỉ cách sửa (`acc init` cho file người dùng, `acc sync` cho file repo). Hook đầu phiên tự sửa entry cấp người dùng theo `~/.acc/bin/acc-cli.json` và ghi `~/.acc/mcp-repair.log`, không đụng file repo, file đã git theo dõi hay server khác, và để nguyên entry `acc` trần. Nếu chính binary node không còn, hook không chạy được và không ai sửa.

## Phê duyệt gateway

`acc gateway policy list [--workspace <id>]` hiển thị cấu hình trong `<ACC_HOME>/gateway/policy.yaml`.
Dùng `acc gateway policy set <server>/<tool|*> allow|ask|deny [--workspace <id>]` để sửa một quy tắc.
Ví dụ, `acc gateway policy set figma/get_design_context allow --workspace shop-web` cho phép tool đó trong shop-web.
Quy tắc workspace được ưu tiên trước quy tắc máy. Trong mỗi phạm vi, tên tool cụ thể được ưu tiên trước `*`.
Có thể dùng `{access: read, approval: ask}`. Chỉ server có `trustAnnotations: true` mới được tự khai báo quyền đọc.
Mặc định ACC cho phép đọc và hỏi trước khi ghi, xóa hoặc gọi tool chưa biết. Nếu tệp lỗi, ACC luôn hỏi.

Cả `call_tool` và `acc_call_tool` đều hỏi qua MCP trước, sau đó qua dashboard nếu ứng dụng không hỗ trợ.
Bạn có thể cho phép một lần, cho phép tool đó trong kết nối này hoặc từ chối. Thẻ hết hạn sau năm phút.
Nếu không có nơi phê duyệt, kết quả từ chối kèm lệnh cấp quyền.

`acc gateway calls [--workspace <id>] [--since 7d]` liệt kê cả lần bị từ chối dù đã tắt telemetry.
Sessions hiển thị quyền, quyết định và nguồn phê duyệt. ACC chỉ lưu tóm tắt đối số đã che thông tin nhạy cảm khi bật ghi nội dung.
Bản ghi không có phiên bị xóa sau 90 ngày.

- **Mở ở đâu:** Sessions để xem lịch sử, Agents để duyệt yêu cầu.
- **CLI / MCP:** `acc gateway policy`, `acc gateway calls`, `find_mcp`, `call_tool`.
- **Cài đặt:** Quy tắc máy và workspace trong `gateway/policy.yaml`.
- **Giới hạn:** Quyền theo phiên chỉ áp dụng cho một tool trên một kết nối.
