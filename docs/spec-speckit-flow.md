# ACC — Spec: Flow Spec Kit theo từng spec

> Trạng thái: Draft v0.1 · 04/12/2026 · Owner: Thiên · Người viết: AC Center
> Liên quan: `docs/spec-phase1.md` §13 (suy ra stage), `docs/spec-tool-hub.md` (Spec Kit sở hữu `.specify/` và `specs/`).

## 0. Tóm tắt

Spec Kit đã định nghĩa một flow cố định. ACC không cho kéo thả để đổi thứ tự bước.

Anh cần, trên màn hình của một spec:

1. Bật hoặc tắt một hay nhiều bước mà spec đó không dùng.
2. Mỗi spec có config riêng. Mặc định lấy từ Settings.
3. Thấy extension của Spec Kit gắn trước hoặc sau bước nào.
4. Thấy agent nào đã làm tới đâu, và gán agent cho từng bước hoặc cho cả flow.
5. Có khung chat với agent ngay tại spec đó để bàn tiếp.

ACC chỉ lưu lớp config của mình trong database ACC. Không ghi `.specify/` và không ghi `specs/`.

## 1. Quyết định của owner

1. Không sửa thứ tự flow. Không có kéo thả để sắp xếp bước.
2. Chỉ bật/tắt node. Node tắt nghĩa là spec này không cần bước đó.
3. Config theo từng spec. Mặc định chung nằm ở Settings.
4. Có UI chat agent tại màn hình spec.
5. Theo dõi agent đã làm đến đâu. Gán agent cho từng bước hoặc cả flow.
6. Extension gắn vào hook trước/sau lệnh lõi, không thành một flow mới do ACC tự đặt.

## 2. Hiện trạng

- Stage suy ra từ file trong `specs/<feature>/`: `specify`, `clarify`, `plan`, `tasks`, `implement`, `converge`, `done` (`packages/core/src/speckit/stage.ts`).
- Library → Spec Kit → Preset, mục "Specs in progress": chấm phase theo thứ tự specify · clarify · plan · tasks · implement · review. Chấm review luôn trống. Cột Agent luôn là dấu gạch ngang.
- Tab Spec Kit của workspace liệt kê feature, stage, số task, link sang Sessions. `WorkflowFeature.sessions` được nạp nhưng không vẽ.
- `skipClarify` được tính khi flow đã qua clarify mà `spec.md` không có mục Clarifications, nhưng không hiện.
- Bảng `spec_features` trong database thật: 0 dòng. Tiến độ đang đọc từ đĩa.
- Phiên gắn `spec_feature`: 8 / 946. Phiên có file dưới `specs/`: 47. Đường dẫn file là tín hiệu tốt hơn cột `spec_feature`.
- Trang Library → Spec Kit → Extensions chỉ liệt kê `registry/speckit/extensions/` (security-review). ACC đọc danh sách extension đã cài trong `.specify/extensions.yml`, không đọc hook.
- Chat ACP đã có ở trang Agents (`/console`) khi `experimental.acp` bật. Máy này đang bật. Chưa gắn vào một spec.
- Agent ACP: kiro, cursor, claude, codex, hermes.

## 3. Node của flow

### 3.1 Bước lõi

Thứ tự cố định, lấy từ stage ACC đã suy ra, bỏ `done` vì đó là trạng thái kết thúc chứ không phải bước để tắt:

1. specify
2. clarify
3. plan
4. tasks
5. implement
6. converge

`done` hiện như trạng thái của spec, không có công tắc.

Tên "review" trên bảng Library không phải bước lõi. Không thêm node review vào flow chính.

### 3.2 Extension gắn trước hoặc sau bước lõi

Nguồn: `.specify/extensions.yml` của workspace, mục `hooks`. Chỉ đọc.

Các điểm gắn đã thấy: `before_constitution`, `after_constitution`, `before_specify`, `after_specify`, `before_clarify`, `after_clarify`, `before_plan`, `after_plan`, `before_tasks`, `after_tasks`, `before_implement`, `after_implement`, `before_converge`, và các điểm checklist, analyze, taskstoissues, init.

Trên màn hình một spec:

- Hook `before_<bước>` nằm ngay trên bước lõi đó.
- Hook `after_<bước>` nằm ngay dưới bước lõi đó.
- `before_constitution`, `after_constitution`, `after_init` không thuộc flow của một feature. Không đưa vào màn hình spec. Có thể bỏ qua ở bản này.

Mỗi dòng extension hiện:

- Tên extension và command.
- Spec Kit đang bật hay tắt hook đó (`enabled` trong `extensions.yml`), chỉ đọc.
- `optional`: bắt buộc hay được bỏ qua, chỉ đọc.
- Công tắc ACC cho spec này: dùng hay không dùng.

### 3.3 Bước phụ do workflow chèn

Một số workspace có workflow riêng chèn lệnh thành bước, ví dụ eShop `eshop-e2e`: specify → clarify → red-team → plan → tasks → analyze → implement, xen gate người duyệt.

- Nếu một step trong workflow không phải bước lõi và không phải gate, hiện nó như **bước phụ** giữa hai bước lõi lân cận, đúng vị trí trong file workflow.
- Nếu bước phụ đó trùng extension đã hiện ở hook trước/sau, chỉ hiện một lần, ở vị trí workflow, và ghi chú hook tương ứng.
- Gate (`type: gate`) hiện như nhãn "cần duyệt", không có công tắc ở bản này.
- Không đổi thứ tự bước lõi để khớp workflow. Bước phụ là phần chèn, không phải sắp xếp lại.

Nếu workspace có nhiều workflow, ưu tiên workflow không phải bản bundled `speckit` khi nó có bước phụ. Nếu không có, chỉ hiện hook.

## 4. Config bật/tắt

Hai tầng:

1. **Mặc định chung** ở Settings → Spec Kit flow. Áp dụng cho mọi spec chưa override.
2. **Override của một spec** (`workspace_id` + `feature_id`).

Giá trị hiệu lực:

- Có override của spec → dùng override.
- Không có → dùng mặc định Settings.
- Settings chưa lưu → bật.

Áp dụng cho bước lõi, extension hook, và bước phụ.

Nút "Dùng mặc định" trên spec xoá override của node đó, quay về Settings.

Tắt node trong ACC **không** sửa `extensions.yml` và **không** tắt lệnh Spec Kit. Giao diện ghi rõ: "ACC chỉ bỏ bước này khi tính tiến độ và khi nói với agent trong khung chat. Lệnh Spec Kit vẫn chạy được nếu anh gọi."

Tiến độ:

- Stage suy ra từ file giữ nguyên, vẫn hiện.
- Thêm "bước bắt buộc tiếp theo": bước đang bật đầu tiên chưa xong, theo thứ tự hiển thị (lõi + bước phụ).
- Node tắt có kiểu hiển thị riêng (off), không tính là chưa làm.
- `skipClarify` nếu đúng thì hiện chú thích "không thấy mục Clarifications". Không tự tắt clarify. Chỉ công tắc của anh mới tắt.

## 5. Agent: đã làm và được gán

Hai khái niệm tách nhau.

**Đã làm (quan sát):** từ phiên agent.

- Một phiên thuộc spec nếu `spec_feature` trùng feature, hoặc phiên sửa file `specs/<feature>/...`.
- Gắn phiên vào bước theo file đã sửa:
  - `spec.md` → specify. Nếu spec có mục Clarifications thì cũng gắn clarify.
  - `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/` → plan.
  - `tasks.md` → tasks. Nếu có mục Convergence thì cũng gắn converge.
  - File implement không có artifact riêng. Nếu stage suy ra là implement hoặc done và phiên sửa code ngoài `specs/`, gắn vào implement chỉ khi phiên đã gắn spec này. Nếu không chắc, gắn vào cả flow, không đoán bước.
- Hiện công cụ của phiên: kiro, cursor, và target khác nếu có.
- Cột Agent ở "Specs in progress" lấy danh sách công cụ đã quan sát. Không còn dấu gạch ngang khi có phiên. Không có phiên thì vẫn là gạch ngang.

**Được gán (anh chọn):**

- Gán một agent cho cả flow, hoặc cho từng bước (lõi, bước phụ, extension).
- Agent chọn được: kiro, cursor, claude, codex, hermes (chỉ khi target bật, nhãn untested). Thêm "chưa gán".
- Bước có gán riêng thì hiện gán riêng. Không có thì kế thừa gán của cả flow. Không có cả hai thì "chưa gán".
- Gán không tự chạy agent.

## 6. Chat tại spec

Cột phải của màn hình spec là khung chat ACP, dùng lại phần chat của trang Agents (start, gửi, huỷ lượt, approval, stop). Không làm giao thức chat mới.

- Chọn agent để chat: mặc định là agent được gán cho cả flow, nếu có. Không thì để anh chọn.
- Khi bắt đầu phiên từ màn hình này, ACC đưa một tin ngữ cảnh vào prompt đầu, và hiện tin đó trong chat để anh thấy agent đã được báo gì:
  - workspace, feature, stage suy ra
  - từng node: bật/tắt, mặc định hay override
  - extension trước/sau và trạng thái Spec Kit `enabled`
  - agent đã quan sát và agent được gán
  - câu: không sửa `.specify/` hay `specs/` chỉ vì config ACC, trừ khi anh yêu cầu.
- Nếu `experimental.acp` tắt, khung chat nói cách bật (Settings → Display hoặc `acc experimental acp on`). Không giả lập chat.
- Nếu start session lỗi UNIQUE vì bản dist cũ của `@acc/db`, hiện lỗi đó. Không khởi động lại dev server cổng 3456.

## 7. Màn hình

### 7.1 Chi tiết một spec

Route: `/library/speckit/specs/<workspace>/<feature>`.

Trái: danh sách dọc, thứ tự cố định.

Mỗi bước lõi:

- Tên bước
- Trạng thái file: done / running / not started
- Công tắc bật/tắt
- Nhãn nguồn: mặc định hoặc riêng spec này
- Agent đã làm
- Chọn agent được gán

Trước và sau bước: các extension hook.

Giữa các bước lõi: bước phụ từ workflow, nếu có.

Trên cùng: gán agent cho cả flow, stage suy ra, task done/total.

Phải: chat.

Dùng component từ `@acc/ui` (Switch, Button, Select, Card). Không thêm bộ UI khác.

### 7.2 Danh sách

- "Specs in progress": tên spec link tới màn hình chi tiết. Cột Agent hiện công cụ đã quan sát.
- Tab Spec Kit của workspace: thêm link tới cùng màn hình chi tiết, và hiện agent đã quan sát nếu có.

### 7.3 Settings

Thêm Settings → Spec Kit flow (`/settings/speckit`).

- Công tắc mặc định cho 6 bước lõi.
- Không bắt Settings liệt kê mọi extension của mọi workspace. Extension mặc định: bật, trừ khi anh tắt trên từng spec. Nếu sau này cần mặc định theo extension, làm sau.
- Ghi chú: đây là mặc định của ACC, không ghi vào Spec Kit.

## 8. Dữ liệu

Lưu trong `~/.acc/acc.db`, bảng mới. Không lưu vào repo.

```sql
CREATE TABLE speckit_flow_defaults (
  node_key text PRIMARY KEY,
  enabled text NOT NULL CHECK (enabled IN ('on', 'off')),
  updated_at text NOT NULL
);

CREATE TABLE speckit_flow_overrides (
  workspace_id text NOT NULL,
  feature_id text NOT NULL,
  node_key text NOT NULL,
  enabled text NOT NULL CHECK (enabled IN ('on', 'off')),
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, feature_id, node_key)
);

CREATE TABLE speckit_flow_assignments (
  workspace_id text NOT NULL,
  feature_id text NOT NULL,
  node_key text NOT NULL, -- '' = cả flow
  agent_id text NOT NULL,
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, feature_id, node_key)
);
```

`node_key`:

- Bước lõi: `specify` | `clarify` | `plan` | `tasks` | `implement` | `converge`
- Hook: `hook:<before|after>:<anchor>:<extension>:<command>`
- Bước phụ workflow: `workflow:<workflow-id>:<step-id>`

Thêm bảng bằng `CREATE TABLE IF NOT EXISTS` trong đường migration hiện có. Không migrate database thật trong test. Test dùng `ACC_HOME` tạm.

## 9. Đồ thị Archify trên web

Owner (04/12 00:36): "tôi còn muốn vẽ đồ thị archify lên web nữa".
Owner (04/12 00:38): "đồ thị này sẽ sinh ra từ các repo có trên acc, sau đó maybe liên kết lại với nhau thì sao?"

Đây không phải đồ thị các bước Spec Kit. Đồ thị Archify là đồ thị kiến trúc của từng repo đã đăng ký trên ACC. Một trang tổng trên web ACC hiện các repo đó và mở được đồ thị của từng repo.

Repo đang đăng ký lúc 04/12: `agent-control-center`, `shop-web`, `shop-global`, `shop-seller`, `family-expense`. Chưa repo nào có thư mục `.archify/`.

Archify đã vendor: `registry/tools/vendor/archify` 3.3.4.
- Diagram kiến trúc: `archify render architecture <input.json> <output.html>`.
- Phân tích repo từ mã: `archify code-analysis prepare <repo-root> --out <dir>` tạo `analysis/repo.analysis.html`.
- Nối sang diagram khác: node có `href` hoặc `drilldowns`. Đích chỉ là file `.html` cùng thư mục. Không nhận `../`, đường dẫn tuyệt đối, hay URL. Diagram con có thể đặt `meta.parentHref` để có nút Back.

### 9.1 Một đồ thị cho mỗi repo

- Mỗi workspace đăng ký có một đồ thị kiến trúc Archify.
- Nguồn: chạy `code-analysis prepare` trên path của workspace, hoặc một `candidate.json` kiến trúc nếu đã có. Không bịa node.
- Lưu dưới `ACC_HOME`, ví dụ `~/.acc/archify/repos/<workspace-id>/`. Không ghi `.archify/` trong repo, không ghi `.specify/` hay `specs/`.
- Trên web: trang Library hoặc một mục Archify liệt kê repo, mở đồ thị của repo đó trong iframe. Chỉ phục vụ file trong cache Archify của ACC.

### 9.2 Đồ thị tổng liên kết các repo

- Một diagram overview, mỗi node là một repo đã đăng ký.
- Click node mở đồ thị của repo đó. Dùng `drilldowns`/`href` của Archify, các file HTML nằm cùng một thư mục cache để thỏa điều kiện cùng thư mục.
- Nút Back từ đồ thị repo về overview qua `meta.parentHref`.

Hai loại "liên kết" khác nhau:

1. **Liên kết để mở**: từ overview sang đồ thị repo. Làm ở bản này.
2. **Cạnh phụ thuộc giữa repo**: mũi tên "repo A gọi repo B". Chỉ vẽ khi có bằng chứng, ví dụ dependency trong `package.json` trỏ tới package của repo khác đã đăng ký, hoặc hợp đồng API đã ghi. Không suy ra cạnh chỉ vì hai repo cùng công ty.

Lúc kiểm tra `package.json`: eShop D2C có một package branding nội bộ, Seller Center có một package common nội bộ. Hai package đó (scope công ty) không phải workspace đã đăng ký trên ACC. Chưa thấy cạnh trực tiếp giữa 5 repo đã đăng ký. Vì vậy overview bản đầu chỉ liên kết để mở, chưa vẽ cạnh phụ thuộc.

### 9.3 Không làm trong phần này

- Không dùng đồ thị Archify để thay danh sách bật/tắt bước Spec Kit.
- Không ghi vào repo người dùng.
- Không tự vẽ quan hệ giữa repo khi không có bằng chứng.

Nghiệm thu thêm:

12. Web ACC có trang đồ thị Archify liệt kê các repo đã đăng ký.
13. Mỗi repo mở được đồ thị kiến trúc của chính nó, file nằm trong `ACC_HOME`.
14. Overview có một node cho mỗi repo đã đăng ký. Click node mở đồ thị repo đó. Từ đồ thị repo quay lại overview được.
15. Không có cạnh phụ thuộc giữa hai repo nếu không có bằng chứng.

## 10. Không làm

- Kéo thả đổi thứ tự.
- Ghi `.specify/extensions.yml`, workflow yaml, hoặc file trong `specs/`.
- Tự chạy bước Spec Kit.
- Team Center, phân quyền nhiều người.
- Đổi hành vi promote memory.

## 11. Nghiệm thu

1. Mở một spec thấy 6 bước lõi đúng thứ tự, không kéo thả được.
2. Tắt một bước trên spec chỉ đổi spec đó. Spec khác vẫn theo Settings.
3. Đổi mặc định ở Settings đổi các spec chưa override, không đổi spec đã override.
4. "Dùng mặc định" xoá override.
5. Extension của workspace hiện trước hoặc sau đúng bước hook. Trạng thái `enabled` của Spec Kit hiện chỉ đọc.
6. Bước phụ như red-team trên eShop hiện giữa clarify và plan, không nhân đôi nếu đã là hook.
7. Cột Agent không còn luôn là gạch ngang khi có phiên đã sửa `specs/<feature>/`.
8. Gán agent cho cả flow và cho một bước lưu lại sau khi tải lại trang.
9. Khung chat nằm cạnh flow. Khi ACP tắt thì báo cách bật. Khi ACP bật thì start được phiên trong workspace của spec và prompt đầu có ngữ cảnh spec.
10. Không có thay đổi file trong `.specify/` hoặc `specs/` do các thao tác trên.
11. lint, typecheck, test với `ACC_HOME` tạm.
