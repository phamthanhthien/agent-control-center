---
title: Spec Kit
order: 10
icon: layers
summary: Cài và theo dõi Spec Kit trong từng repo, xem flow của một spec với công tắc từng bước, gán agent và chat ngay tại spec.
---

# Spec Kit

ACC không thay Spec Kit. Spec Kit sở hữu `.specify/` và `specs/` trong repo. ACC cài preset và extension, đọc tiến độ từ file, và lưu lớp cấu hình riêng (công tắc bước, agent được gán) trong `~/.acc/acc.db`. ACC không ghi vào `.specify/` hay `specs/` khi bạn đổi công tắc hoặc gán agent.

## Preset

Mô tả: trang tổng quan Spec Kit trên mọi workspace. Bốn thẻ trên cùng: phiên bản CLI `specify`, preset, số integration đang dùng, số workspace đã có constitution. Dưới đó là bảng **Integrations per workspace** (integration, preset, file), bảng **Constitution** (phiên bản, lần sửa cuối, trạng thái `present`, `behind` hoặc `none`) và bảng **Specs in progress** (workspace, spec, chấm giai đoạn, tiến độ task, agent, lần cập nhật). Tên spec là link sang trang chi tiết. Nút **Re-check** đọc lại dữ liệu. Nút **Update preset** hỏi xác nhận rồi chạy `acc speckit install` cho từng workspace đã cài Spec Kit.

- **Mở ở đâu:** [Library › Preset](/library/speckit/preset) (menu Library, nhóm Spec Kit).
- **CLI / MCP:** `acc speckit status [repo] [--all]`, `acc speckit install [repo]`. MCP: `get_constitution`.
- **Cài đặt:** preset nằm ở `registry/speckit/preset/` (`preset.yml` id `acc-constitution`, `constitution-template.md`). Phiên bản `specify` ghim trong `registry/tools/speckit.yaml` là `1.4.6`.
- **Giới hạn:** nếu chưa có `specify` thì trang và lệnh in hướng dẫn cài (`uv tool install specify-cli`), không tự cài. File của Spec Kit như `.specify/` hiện là file ngoài: ACC không ghi lại và không tính là drift. Cột Agent là agent được gán cho cả flow, nếu không có thì là công cụ của phiên mới nhất gắn với spec.

## Extensions

Mô tả: danh sách extension ACC mang theo, mỗi thư mục con của `registry/speckit/extensions/`. Hiện có `security-review`. Mỗi dòng hiện tên (lấy từ tiêu đề H1 của `extension.md`), id và các file.

- **Mở ở đâu:** [Library › Extensions](/library/speckit/extensions).
- **CLI / MCP:** `acc speckit install [repo]` thêm extension `security-review` vào repo bằng `specify extension add --dev`.
- **Cài đặt:** thêm thư mục dưới `registry/speckit/extensions/`.
- **Giới hạn:** trang chỉ liệt kê extension trong registry của ACC, không liệt kê extension đã cài trong repo. `acc speckit install` hiện chỉ cài `security-review`. Extension đã cài trong repo chỉ hiện ở trang spec, đọc từ `.specify/extensions.yml`.

## Các giai đoạn của một spec

Mô tả: ACC suy ra giai đoạn từ file trong `specs/<feature>/`, có 7 giai đoạn: `specify`, `clarify`, `plan`, `tasks`, `implement`, `converge`, `done`. Quy tắc, giai đoạn xa nhất mà điều kiện đúng sẽ thắng: có `spec.md` là `specify`, và là `clarify` khi `spec.md` có mục Clarifications. Có `plan.md` là `plan`. Có `tasks.md` là `tasks`. Có task đã tick (`- [x]`) là `implement`. Có mục `## Phase N: Convergence` là `converge`. Tick hết task, có mục Convergence và mục cuối không thêm task nào là `done`. Tick hết mà chưa có mục Convergence thì vẫn là `implement`. Thư mục không có file Spec Kit nào thì không tính là spec. Giai đoạn `done` là trạng thái của cả spec, không phải bước có công tắc.

- **Mở ở đâu:** cột phase ở [Library › Preset](/library/speckit/preset), chấm `done`, `running`, `not started`. Nhãn `clarify skipped` hiện khi spec đã qua clarify mà `spec.md` không có mục Clarifications.
- **CLI / MCP:** `acc workflow status [workspace] [--json]`. MCP: `workflow_status`.
- **Cài đặt:** không có.
- **Giới hạn:** chỉ đếm dòng task `- [ ]` và `- [x]` của `tasks.md`, bỏ qua khối code. `clarify skipped` chỉ là ghi chú, ACC không tự tắt bước clarify. Thư mục con của `specs/` bắt đầu bằng dấu chấm bị bỏ qua. Thư mục `.kiro/specs/` của Kiro không phải spec Spec Kit.

## Trang chi tiết một spec

Mô tả: màn hình của một spec, bên trái là flow, bên phải là khung chat. Phần đầu hiện tên spec (H1 của `spec.md`), giai đoạn, thanh task `done / total`, ô chọn **Flow agent** và thanh các bước. Dưới là sáu bước lõi theo thứ tự cố định `specify`, `clarify`, `plan`, `tasks`, `implement`, `converge`; không kéo thả để đổi thứ tự. Quanh mỗi bước có extension gắn trước (`before_<bước>`) và sau (`after_<bước>`) lấy từ `.specify/extensions.yml`, kèm trạng thái `enabled` và `optional` của Spec Kit (chỉ đọc). Nếu workspace có workflow riêng (không phải bản `speckit` đi kèm) có bước ngoài sáu bước lõi, các bước đó hiện đúng vị trí trong file workflow, bước trùng với hook chỉ hiện một lần. Gate (`type: gate`) hiện là nhãn cần duyệt, không có công tắc. Mỗi bước hiện trạng thái file (`done`, `running`, `not started`) và agent đã làm. Dòng **Next** cho biết bước bắt buộc kế tiếp: bước đang bật đầu tiên chưa xong.

- **Mở ở đâu:** `/library/speckit/specs/<workspace>/<feature>`, mở từ tên spec ở [Library › Preset](/library/speckit/preset) hoặc nút **Flow** ở tab Spec Kit của workspace.
- **CLI / MCP:** `acc workflow status [workspace] [--json]` cho giai đoạn và task. MCP: `workflow_status`. Không có lệnh cho công tắc và agent được gán.
- **Cài đặt:** dữ liệu lưu trong `acc.db` (bảng `speckit_flow_defaults`, `speckit_flow_overrides`, `speckit_flow_assignments`). Danh sách agent chọn được: `kiro`, `cursor`, `claude`, `codex`, `hermes` (Hermes Agent, chỉ hiện khi target hermes bật, kèm nhãn "untested").
- **Giới hạn:** trang trả 404 nếu workspace chưa đăng ký hoặc không có thư mục `specs/<feature>`. Tên feature chỉ gồm chữ, số, `.`, `_`, `-` và tối đa 120 ký tự. Thay đổi chỉ ghi vào `acc.db`, chỉ nhận yêu cầu từ máy cục bộ. ACC không tự chạy bước Spec Kit.

## Công tắc bước của một spec

Mô tả: mỗi bước lõi, extension và bước phụ của workflow có công tắc bật hoặc tắt cho riêng spec này. Giá trị hiệu lực: lựa chọn riêng của spec, nếu không có thì mặc định ở Settings, nếu chưa lưu gì thì bật. Mỗi dòng ghi nguồn giá trị (mặc định hay riêng spec này) và có nút đặt lại về mặc định (xóa lựa chọn riêng). Bước tắt không tính vào tiến độ và không được đưa vào ngữ cảnh gửi cho agent trong chat.

- **Mở ở đâu:** [Library › Preset](/library/speckit/preset), chọn một spec, công tắc ở từng dòng bước.
- **CLI / MCP:** Không có.
- **Cài đặt:** mặc định chung ở [Library › Spec Kit › Defaults](/library/speckit/defaults). Khóa lưu: tên bước lõi, `hook:<before|after>:<bước>:<extension>:<lệnh>`, `workflow:<workflow>:<step>`.
- **Giới hạn:** công tắc chỉ là lựa chọn của ACC. Tắt không sửa `.specify/extensions.yml` và không chặn lệnh Spec Kit, lệnh vẫn chạy nếu bạn gọi. Thay đổi mặc định ở Settings không đổi spec đã có lựa chọn riêng. Gate không có công tắc.

## Gán agent và agent đã làm

Mô tả: hai khái niệm tách nhau. **Được gán** là agent bạn chọn cho cả flow (ô **Flow agent**) hoặc cho từng bước. Bước có gán riêng dùng gán riêng, không thì kế thừa gán của cả flow, không có cả hai thì `not assigned`. Gán không chạy agent. **Đã làm** là công cụ ACC quan sát từ phiên: một phiên thuộc spec khi `spec_feature` của phiên khớp feature hoặc phiên sửa file dưới `specs/<feature>/`. Bước được suy từ file: `spec.md` là `specify` (và `clarify` nếu có mục Clarifications), `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/` là `plan`, `tasks.md` là `tasks` (và `converge` nếu có mục Convergence). Sửa mã ngoài `specs/` chỉ tính là `implement` khi spec đã tới `implement` hoặc xa hơn. Phiên không đặt được vào bước nào chỉ tính cho cả flow.

- **Mở ở đâu:** trang chi tiết spec, ô **Flow agent** và ô chọn agent ở từng bước. Phần **Seen on this spec** liệt kê công cụ đã quan sát.
- **CLI / MCP:** Không có.
- **Cài đặt:** gán lưu trong `acc.db` (bảng `speckit_flow_assignments`), khóa rỗng nghĩa là cả flow.
- **Giới hạn:** chọn agent không đổi gì trong repo.

## Chat tại spec

Mô tả: cột bên phải của trang spec là khung chat agent chạy qua ACP, dùng cùng phần chat với trang Console (bắt đầu phiên, gửi tin, hủy lượt, duyệt yêu cầu, dừng). Chọn agent (mặc định là agent gán cho cả flow nếu có) rồi **Start session**. Tin đầu tiên mang ngữ cảnh do ACC dựng: workspace, feature, giai đoạn, task, bước kế tiếp, từng bước bật hay tắt và nguồn của giá trị, extension và trạng thái Spec Kit, agent đã quan sát và agent được gán, kèm câu dặn không sửa `.specify/` hay `specs/` chỉ vì cấu hình ACC. Tin này hiện trong chat để bạn thấy agent được báo gì.

- **Mở ở đâu:** cột phải của `/library/speckit/specs/<workspace>/<feature>`. Phiên đang mở có thêm `?session=<id>` trên URL.
- **CLI / MCP:** `acc run <kiro|cursor> "<prompt>" [--workspace <path>]` chạy agent ACP từ terminal, không kèm ngữ cảnh spec. `acc experimental acp on|off|status`.
- **Cài đặt:** cần bật `experimental.acp` ở [Settings › Display](/settings/display) hoặc `acc experimental acp on`, rồi tải lại trang. Khi tắt, khung chat chỉ hiện hướng dẫn bật.
- **Giới hạn:** ngữ cảnh liệt kê tối đa 60 nút của flow, phần còn lại ghi `... N more`. Công tắc không cấm agent chạy lệnh Spec Kit.

## Tab Spec Kit của workspace

Mô tả: tab liệt kê các feature trong `specs/` của một repo. Mỗi dòng có id feature, giai đoạn, nhãn `clarify skipped` nếu có, agent (gán cho flow, hoặc công cụ của phiên mới nhất gắn với spec), thanh tiến độ, số task, link **Flow** sang trang chi tiết và link xem các phiên của feature. Dưới mỗi dòng tối đa 5 phiên gắn với feature, phần còn lại ghi `+N more`.

- **Mở ở đâu:** [Workspaces](/workspaces), mở một repo, tab **Spec Kit**.
- **CLI / MCP:** `acc workflow status [workspace]`. MCP: `workflow_status`.
- **Cài đặt:** không có.
- **Giới hạn:** repo không có feature Spec Kit thì hiện `No Spec Kit features found in this repo.` Tiến độ đọc trực tiếp từ đĩa lúc mở trang.

## Spec Kit flow trong Settings

Mô tả: mặc định bật hoặc tắt của sáu bước lõi, áp dụng cho mọi spec chưa có lựa chọn riêng. Mỗi bước có một dòng mô tả ngắn và một công tắc. Mặc định ban đầu là bật. Một spec đã tự chọn thì giữ lựa chọn khi bạn đổi mặc định.

- **Mở ở đâu:** [Library › Spec Kit › Defaults](/library/speckit/defaults) (Library, mục Spec Kit, tab Defaults).
- **CLI / MCP:** Không có.
- **Cài đặt:** bảng `speckit_flow_defaults` trong `acc.db`. Không có extension nào được liệt kê ở đây: extension mặc định là bật, chỉ tắt được trên từng spec.
- **Giới hạn:** mặc định chỉ là của ACC, không ghi vào Spec Kit, `.specify/` hay `specs/`. Chỉ nhận yêu cầu từ máy cục bộ.

## Cài và kiểm tra Spec Kit

Mô tả: `acc speckit status` in phiên bản `specify`, đường dẫn preset và danh sách file preset, rồi với repo đã chọn (mặc định thư mục hiện tại, hoặc `--all` cho mọi workspace) lập chỉ mục skill Spec Kit vào `acc.db` và in số integration, số skill theo nguồn. `acc speckit install [repo]` chạy `specify init --here --force --non-interactive --ignore-agent-tools --integration generic --integration-options=--commands-dir .specify/commands/` (chỉ khi chưa có `.specify/integration.json`), rồi `specify preset add --dev <preset> --priority 10` và `specify extension add --dev <extension>`.

- **Mở ở đâu:** nút **Update preset** và **Re-check** ở [Library › Preset](/library/speckit/preset). Công tắc Spec Kit nằm ở [Library › Tools](/library/tools).
- **CLI / MCP:** `acc speckit status [repo] [--all]`, `acc speckit install [repo]`, `acc tools enable speckit --workspace <id>`. Skill Spec Kit phục vụ qua MCP `get_skill`, `list_prompts`.
- **Cài đặt:** công cụ `speckit` trong `registry/tools/speckit.yaml` (mặc định tắt, cần `uv`, `SPECIFY_TELEMETRY=0`).
- **Giới hạn:** lệnh chỉ chạy trong thư mục ACC quản lý (workspace đã đăng ký). Mỗi lệnh `specify` có thời hạn 120 giây. Nếu Spec Kit đã có integration riêng trong repo, ACC để nguyên và `acc sync` chép skill sang các tool Spec Kit chưa cài. Chạy `acc speckit status` ghi chỉ mục vào `acc.db`, không ghi vào repo.

## Trạng thái flow qua CLI và MCP

Mô tả: `acc workflow status [workspace] [--json]` liệt kê feature Spec Kit của workspace: id, giai đoạn, số task và tên. Không có tên workspace thì lấy workspace chứa thư mục hiện tại, nếu không có thì liệt kê mọi workspace đã đăng ký. Tool MCP `workflow_status` trả `workspace`, `branch`, `current` (feature mà tên nhánh git trỏ tới, so với phần sau dấu `/` cuối của tên nhánh) và `features` (`featureId`, `name`, `stage`, `tasksDone`, `tasksTotal`, `updatedAt`).

- **Mở ở đâu:** Không có (CLI và MCP).
- **CLI / MCP:** `acc workflow status [workspace] [--json]`, MCP `workflow_status`, MCP `get_workflow`.
- **Cài đặt:** không có.
- **Giới hạn:** chỉ đọc. `get_workflow` trả các bước chung `plan`, `implement`, `review`, `finalize` và danh sách skill, không phải flow Spec Kit của một spec. Khi ACC tắt cho repo (công tắc handoff), `workflow_status` trả danh sách rỗng.

## Constitution

Mô tả: ACC mang một mẫu constitution chung (`registry/speckit/preset/constitution-template.md`), cài vào repo qua preset `acc-constitution`. Bảng Constitution trên trang Preset so phiên bản trong `.specify/memory/constitution.md` của từng repo với phiên bản mới nhất tìm thấy.

- **Mở ở đâu:** bảng **Constitution** ở [Library › Preset](/library/speckit/preset).
- **CLI / MCP:** MCP `get_constitution` trả `path` và `body` của mẫu, resource `acc://constitution` trả cùng nội dung dạng markdown.
- **Cài đặt:** không có.
- **Giới hạn:** nếu mẫu thiếu, `get_constitution` trả lỗi `constitution template is missing`. Trạng thái `behind` nghĩa là phiên bản thấp hơn bản mới nhất trong các repo, không so với mẫu của ACC. `acc lint` cảnh báo rule trùng nội dung constitution của repo.

## Chưa có

- Các khóa `speckit.*` trong `acc.config.yaml` (`specsDelivery`, `constitution: shared`, `allowRepoOverride`, `constitutionSync`, `kiroSpecs`): không có đoạn code nào đọc, schema để `speckit` là `unknown`. Nguồn: `acc.config.yaml`.
