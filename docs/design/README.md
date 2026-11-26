# ACC design: README

Phiên bản 0.3 (v3) · 2026-11-25. Phạm vi: chỉ thiết kế, chưa có code app. Nguồn: `docs/spec-phase0.md` v0.5.

## Quyết định đã chốt (Resolved decisions)

Trả lời 12 câu hỏi mở của v1 (đánh số theo README v1) và cách đã áp dụng.

| # | Câu hỏi | Quyết định | Đã áp dụng thế nào |
|---|---|---|---|
| 1 | Tên/hue màu chính | Chưa trả lời, giữ đề xuất: palette "Thủy" (navy) của v2 | Không đổi `tokens.css` (chỉ sửa comment đầu file). Màu `drift` magenta đã tính lại tương phản: light khoảng 5,2:1, dark khoảng 6,0:1, đều đạt AA nên giữ (`design-system.md` §2.4) |
| 2 | Theme | Theo hệ điều hành (`prefers-color-scheme`, `enableSystem`) và có nút đổi tay Light / Dark / System | Bỏ `<html class="dark">` cứng ở mọi mockup. `mockups/shell.js` nạp trong `<head>`, đặt class `.dark` từ localStorage hoặc OS trước khi vẽ, theo dõi đổi theme của OS khi đang ở System. Nút ba trạng thái nằm ở thanh trên và trong Settings. `design-system.md` §1 (nguyên tắc 3), §12 |
| 3 | Biểu đồ Activity | SVG vẽ tay, không dùng thư viện | `design-system.md` §8.5 ghi lý do (nhẹ, ít token, đọc trực tiếp `var(--chart-n)`, dễ làm accessible) và điều kiện xem lại. `activity.html` và sparkline trong `skill-detail.html` đã vẽ bằng SVG |
| 4 | Diff viewer | Chọn hướng scale được: thư viện diff, giữ `FileDiff` làm wrapper ACC | `react-diff-view` mặc định, virtualize danh sách hunk trên khoảng 2.000 dòng, trên khoảng 200 KB mở Monaco `DiffEditor` nạp theo yêu cầu (`next/dynamic`). `design-system.md` §8.6. Số liệu kích thước chỉ là ước lượng, cần đo khi làm thật |
| 5 | Hành động ghi ở Phase 1 | Theo spec: có action thì có nút + xác nhận + lệnh `acc ...` tương đương | Hộp xác nhận dùng chung trong `shell.js` (`data-confirm`): Restore, Sync all, Sync repo, tắt adapter, gỡ adapter, cập nhật preset Spec Kit. Mỗi hộp hiện `CliHint` có nút copy. Bảng ở `design-system.md` §15 |
| 6 | Soạn rule trong UI | Để sau. Phase 1 chỉ xem | "Edit rule", "New rule" (và tương tự cho skill, prompt, agent, MCP server) là nút disabled kèm tag "Coming later" và tooltip nói cách làm hiện tại (sửa file trong `registry/`). Có ở `library.html`, `rule-detail.html`, `skill-detail.html`, `prompts.html`, `agents.html`, `mcp-hooks.html` |
| 7 | Drift: hành động | Hiện chỉ "Restore" | "Contribute as PR" disabled, tag "soon", ở `workspaces-drift.html`. Xoá "Adopt local edit" khỏi `FileDiff` (§8.3) |
| 8 | Máy (machine) | Tự phát hiện khi `acc init` (hostname, OS, machine id), không cấu hình tay trong UI | Menu máy ở thanh trên là danh sách chỉ đọc, link tới `machines.html`. Tab Machines đã bỏ khỏi `workspaces-drift.html` (xem Task 4 addendum); máy xem ở `machines.html`. Nút "Add machine" disabled "Not available". `design-system.md` §16 |
| 9 | Vẽ đủ các trang còn thiếu | Làm hết | 11 trang mới (mục dưới) + `overview.vi.html`; tất cả có trong `index.html` và sidebar của mọi mockup, chia nhóm Monitor / Registry / Integrations / System |
| 10 | Chỉ cài component thật sự dùng | Từng component, không cài hàng loạt, không `animate all` | `design-system.md` §6 (đầu mục), §8.1, §8.2 viết lại; §8.4 là bảng đúng component cho từng màn hình. Bỏ ContextMenu, HoverCard, Combobox riêng, Toggle đơn khỏi danh sách |
| 11 | Tiếng Việt | i18n `vi` + `en`, nút đổi ngôn ngữ ở thanh trên mọi mockup, ít nhất một mockup Việt hoá đầy đủ | `overview.vi.html` dịch toàn bộ, nút EN / VI trên `overview.html` và `overview.vi.html` trỏ qua lại. Ở các trang khác nút lưu lựa chọn và dịch phần khung (sidebar, thanh trên, hộp thoại, palette); nội dung trang vẫn tiếng Anh. Cách làm thật: `next-intl`, locale lưu cookie `NEXT_LOCALE`, không prefix URL, `vi.json` là file gốc, key theo cấu trúc (`design-system.md` §13) |
| 12 | Quyền riêng tư telemetry | Nút "Redact names" ẩn tên workspace/repo/máy, lưu localStorage | Nút con mắt ở thanh trên mọi mockup + công tắc trong Settings > Privacy. Bật thì thêm class `redact` lên `<html>` và `shell.js` che tên (`repo-•••`, `machine-•••`, kể cả đoạn tên trong đường dẫn). Công tắc Telemetry on/off tách riêng. `design-system.md` §14 |

### Trả lời các câu hỏi mở của v2

| # v2 | Câu hỏi | Trả lời |
|---|---|---|
| 1 | Màu `drift` | Giữ magenta, đạt AA (số ở §2.4) |
| 2 | Primary dark | Giữ `#60a5fa` (chưa có ý kiến khác) |
| 3 | Dark mặc định, tắt `enableSystem` | Đổi: theo OS (mục 2 ở trên) |
| 4 | Thư viện biểu đồ | SVG tự vẽ (mục 3) |
| 5 | Diff viewer | `react-diff-view` + Monaco theo yêu cầu (mục 4) |
| 6 | Hành động ghi | Theo spec, có xác nhận + CLI (mục 5) |
| 7 | Soạn rule trong UI | Sau (mục 6) |
| 8 | "Adopt local edit" | Chỉ Restore, "Contribute as PR" disabled (mục 7) |
| 9 | Chọn máy từ Phase 1 | Danh sách chỉ đọc, không cấu hình (mục 8) |
| 10 | Repo detail chỉnh `contentMode`/`delivery` | Chỉ đọc, chỉ bật/tắt adapter. Muốn đổi thì dùng CLI / `acc.config.yaml`. Đây là quyết định của tôi theo mục 5 và 6, anh có thể đổi |
| 11 | Nguồn dữ liệu workflow, cổng duyệt | Đọc `specs/*` trên đĩa ở Phase 1 (hook báo về là bước sau). ACC chưa lưu trạng thái duyệt: nút Approve vẫn disabled. Đây là quyết định của tôi, xem câu hỏi mở bên dưới |
| 12 | Agent console chạy qua đâu | Giữ nhãn "later phase". Định hướng: chạy CLI của từng agent bằng tiến trình con, chỉ localhost, hỏi xác nhận trước khi chạy ở chế độ `agent`. Chưa làm sâu thêm |
| 13 | Phạm vi Animate UI | Từng component (mục 10) |
| 14 | Ngôn ngữ | `vi` + `en` (mục 11) |
| 15 | Redact tên | Có (mục 12) |

## Trang mới ở v3 (11 trang + 1 bản Việt)

Cùng shell (sidebar, thanh trên), cùng token, component và mật độ như v2. Mỗi trang là file riêng trong `mockups/`.

| File | Nội dung chính |
|---|---|
| `settings.html` | Giao diện (theme System/Light/Dark, ngôn ngữ vi/en, density default/compact; các nút hoạt động thật), Privacy (Redact names, Telemetry), Paths (`~/.acc/acc.db`, đường dẫn registry, chỉ đọc), MCP server (stdio, cổng HTTP để sau), Máy này (hostname, OS, machine id, chỉ đọc), About |
| `onboarding.html` | Chạy lần đầu = `acc init`, 6 bước (Machine, Tools, Registry, First workspace, Targets, Finish) bấm qua lại được. Thẻ máy phát hiện, bảng công cụ tìm thấy (Cursor, Kiro, Claude Code, Codex, python, uv, specify), chọn đường dẫn registry, thêm workspace đầu tiên, chọn targets. Khung "CLI equivalent" cập nhật theo bước |
| `rule-detail.html` | Rule chỉ đọc: bảng frontmatter (id, mode, globs, scope, layer, critical, locked, version, owner), thân rule đã render, tab output theo adapter (Cursor `.mdc`, Kiro steering, Claude, Codex, AGENTS.md), nơi áp dụng (workspace), kiểm tra lint, lịch sử phiên bản, nút "Edit rule" disabled |
| `skill-detail.html` | SKILL.md: frontmatter (name, description, invocation auto/manual), nội dung đã render, file trong thư mục skill, agent nào nhận và bằng cách nào (file hay MCP prompt), số lần gọi qua MCP (sparkline SVG) |
| `prompts.html` | Danh sách `registry/prompts` + preview, bảng tham số, slash command MCP theo từng agent, nút "Run in console" tới `agent-console.html` |
| `agents.html` | Profile subagent từ `registry/agents` (tên, tools, model hint), bảng hỗ trợ theo adapter, link qua lại với `targets.html` |
| `speckit.html` | Phiên bản `specify`, preset `example-repo` (có bản mới), integrations theo workspace (file của Spec Kit hiện là "foreign"), tình trạng constitution, tiến độ `specs/*` theo repo |
| `versions.html` | Các bản `rules@x.y.z`, changelog, ai đang ở bản nào (workspace và máy), ma trận workspace × máy |
| `machines.html` | Máy tự phát hiện (chỉ đọc): thông tin, workspace theo máy, lần sync cuối, số drift |
| `search.html` | Kết quả tìm kiếm toàn cục (rules, skills, prompts, agents, workspaces) có bộ lọc theo loại và facet, và bảng lệnh ⌘K hiện ở trạng thái mở. ⌘K thật cũng hoạt động trên mọi trang |
| `states.html` | Thư viện trạng thái: rỗng (chưa có workspace, không drift, chưa có sự kiện, MCP không chạy), lỗi (DB bị khoá, không thấy registry, adapter render lỗi, MCP mất kết nối), skeleton, hộp xác nhận (restore, sync all, disable target) |
| `overview.vi.html` | Bản Overview dịch tiếng Việt đầy đủ |

Bổ sung vì spec ngụ ý (không có trong danh sách của anh):
- **Hộp xác nhận dùng chung** (Restore, Sync all, Sync repo, tắt adapter, gỡ adapter, cập nhật preset), mỗi hộp có lệnh CLI.
- **Bảng phím tắt** mở bằng `?` (thiết kế đã nêu ở §10).
- **Machine menu** ở thanh trên (danh sách máy chỉ đọc).
- **Mật độ bảng** (default 40 px / compact 32 px) đổi được trong Settings, áp dụng cho mọi bảng.
- **`index.html`** viết lại, chia nhóm theo sidebar.

## Task 4: điều hướng, danh sách Workspaces, tooltip và hint

- **Điều hướng drill-down.** Sidebar chỉ còn các danh sách cấp cao (đã bỏ Repo detail, Rule detail, Skill detail). `workspaces-drift.html` là danh sách tất cả repo; mỗi dòng và tên repo dẫn tới `repo-detail.html`. Rules & Skills (`library.html`) dẫn tới `rule-detail.html` / `skill-detail.html`. `index.html` có nhóm "Trang chi tiết (vào từ danh sách)".
- **Breadcrumb nhiều cấp** qua `ACC.shell(key, { title, crumbs, parent, back })`, mục sidebar của trang cha được highlight, có link "← Quay lại" ở trang chi tiết.
- **Workspaces** có tìm kiếm, chip lọc (All / Drifted / Synced / Disabled), lọc adapter, sắp xếp (Drifted first mặc định, Name, Last sync), 8 repo mẫu, nút Sync mở hộp xác nhận kèm lệnh `acc sync <repo>`, và trạng thái rỗng.
- **Tooltip và hint.** Một mẫu tooltip trong `shell.js`/`shell.css` (nút ⓘ hoặc `data-tip` trên badge), glossary EN/VI, hint một dòng dưới tiêu đề card. `states.html` có ví dụ hover và focus. Chi tiết và bảng glossary ở `design-system.md` mục "Hints & tooltips".
- Tooltip chưa phủ hết mọi trang: các trang ngoài danh sách trên (activity, machines, versions, speckit, workflow, agents, prompts, settings…) chỉ có thêm link tên repo.
- **Addendum: Drift nằm dưới Workspaces.** Sidebar Monitor = Overview, Workspaces (badge 3), Machines, Activity; không còn mục Drift. `workspaces-drift.html` có 2 tab: All repos (mặc định) và Drift (`#drift`, kèm badge đếm, có Restore all). Tab đồng bộ với hash, điều hướng bằng phím mũi tên. Breadcrumb tab Drift: `ACC › Workspaces › Drift`. ⌘K: "Workspaces › Drift".
- **Addendum: scrollbar mỏng.** `shell.css` áp dụng toàn cục (4px, thumb = primary 45%, hover = primary, có Firefox `scrollbar-width`/`scrollbar-color`) và class `.scrollbar-thin`. `design-system.md` mục "Scrollbars" có snippet Tailwind v4.

## Thay đổi cấu trúc mockup

- Thêm `mockups/shell.js` (sidebar, thanh trên, theme, ngôn ngữ, redact, hộp xác nhận, palette, phím tắt) và `mockups/shell.css`. Mỗi trang gọi `ACC.shell('<key>')`. Đã xoá bản sao `function shell` cũ trong 9 mockup cũ.
- Sidebar mới chia 4 nhóm: Monitor, Registry, Integrations, System (17 mục). Trang chi tiết (Repo, Rule, Skill) không nằm trên sidebar mà vào từ danh sách; Drift là một tab trong Workspaces.
- Mọi mockup nạp `../tokens.css` và `shell.css`; không còn `class="dark"` cứng.

## Nội dung

| File | Mô tả |
|---|---|
| `design-system.md` | Nguyên tắc, màu (Thủy), typography, spacing, status, motion, icon, component (§8.4 bảng theo màn hình, §8.5 biểu đồ, §8.6 diff), bảng dữ liệu, a11y, screen map, theming, i18n (§13), redact (§14), hành động ghi và trạng thái disabled (§15), máy tự phát hiện (§16) |
| `tokens.css` | Biến CSS tương thích shadcn (`:root`, `.dark`), oklch + comment hex |
| `mockups/index.html` | Mục lục theo nhóm, công tắc theme, link bản tiếng Việt |
| `mockups/overview.html`, `overview.vi.html` | Dashboard (EN, VI) |
| `mockups/library.html`, `rule-detail.html`, `skill-detail.html`, `prompts.html`, `agents.html`, `versions.html` | Registry |
| `mockups/workspaces-drift.html`, `repo-detail.html`, `machines.html`, `activity.html` | Giám sát |
| `mockups/targets.html`, `mcp-hooks.html`, `speckit.html`, `workflow.html`, `agent-console.html` | Tích hợp |
| `mockups/search.html`, `settings.html`, `onboarding.html`, `states.html` | Hệ thống |
| `mockups/shell.js`, `shell.css` | Phần dùng chung |

Mockup dùng Tailwind CDN nên cần mạng khi mở, và nạp `../tokens.css` bằng đường dẫn tương đối (mở file trực tiếp trong `design/mockups/` là đủ). Toàn bộ số liệu là dữ liệu ví dụ.

## Hạn chế

- **Chưa chạy thử trên trình duyệt** trong phiên này (không có shell/trình duyệt). Anh nên mở `mockups/index.html` và kiểm tra: đổi theme 3 trạng thái (kể cả đổi theme OS khi đang ở System), nút EN/VI, nút con mắt (redact), các hộp xác nhận, ⌘K, onboarding (bấm qua 6 bước), `workflow.html` và `agent-console.html` (JS cũ vẫn dùng hàm `hydrate` riêng).
- Redact trong mockup chỉ che văn bản hiển thị, chưa che thuộc tính `title` hay giá trị input. Nút copy vẫn copy giá trị thật.
- Ngoài `overview.vi.html`, nội dung các trang vẫn tiếng Anh; chỉ phần khung đổi theo ngôn ngữ.
- `overview.html` và vài mockup cũ vẫn còn khai báo `I`/`ic` cục bộ (dùng cho script riêng của trang). Không ảnh hưởng hoạt động; có thể gọn lại khi code thật.
- Lệnh `acc ...` trong hộp xác nhận và onboarding (`acc workspace add`, `acc target disable`, `acc speckit preset update`...) là ví dụ chưa đối chiếu với CLI thật. Tên slash command MCP trong `prompts.html` cũng là ví dụ.
- Tên component Animate UI trong `design-system.md` vẫn là ý định, cần đối chiếu registry khi cài. Kích thước bundle của `react-diff-view`/Monaco chưa đo.
- Tương phản ghi trong §2.4 là tính tay theo công thức WCAG cho riêng màu `drift`, các màu khác còn là ước tính. Chưa đo bằng công cụ.
- Font Geist có bộ ký tự tiếng Việt đầy đủ hay không chưa kiểm chứng (§13).

## Câu hỏi mở (mới)

1. **Redact và nút copy**: khi đang ẩn tên, nút copy path nên copy giá trị thật (tiện) hay giá trị đã che (an toàn hơn)? Mockup đang copy giá trị thật.
2. **Dịch nội dung các trang còn lại**: dịch toàn bộ 20 trang ngay khi làm app, hay chỉ khung + vài trang chính ở Phase 1?
3. **Phím tắt `g o`, `g l`...**: chỉ ghi trong bảng phím tắt, chưa nối vào mockup. Có cần demo trong mockup không?
4. **Spec Kit preset update**: ACC chỉ ghi nhận phiên bản và để Spec Kit tự ghi file (đang vẽ vậy). Hay ACC nên chạy lệnh `specify` thay anh?
5. **Cổng duyệt (approval gate) của workflow**: ACC có lưu trạng thái duyệt trong DB không, hay chỉ đọc từ git/PR? Hiện nút Approve disabled.
6. **Agent console (phase sau)**: tiến trình con hay MCP/ACP, và quyền chạy ở chế độ `agent`. Chưa chốt.
7. **Kho ảnh chụp**: có cần xuất ảnh chụp mockup (light/dark, vi/en) để review không? Cần trình duyệt.
8. **Số lượng prompt/agent trong ví dụ**: mockup dùng 5 prompt, 3 agent, 14 rule, 9 skill cho nhất quán giữa các trang. Số thật sẽ lấy từ `registry/`.

## Phase 1 mockups (25/11/2026)

Nguồn: `docs/spec-phase1.md` §14.2–§14.5. Dữ liệu vẫn là ví dụ.

- `mockups/sessions.html` (`/sessions`, nhóm Monitor, ngay dưới Overview): dải KPI, bộ lọc lưu trong URL hash, badge Rules (`Got rules (MCP)` / `Rules in repo only` / `No rules`), cờ file bị khoá, trạng thái `Running` màu cyan, khối Hook health. Có bốn trạng thái xem thử (nút "Preview state" chỉ có trong mockup): có dữ liệu, chưa cài hooks, đã cài chưa có event, hooks chưa báo.
- `mockups/session-detail.html` (`/sessions/[id]`, chỉ mở bằng drill-down): header, thẻ Compliance, timeline theo lượt (không có lời agent, không có diff, chỉ `+N −M`), file đã đụng, bảng event thu gọn, badge "Inferred session". Ba phiên mẫu chọn bằng hash (`#ses_01J9X2M8RC`, `#ses_01J9X4KQ7A`, `#ses_01J9W7P3ZD`).
- `mockups/workflow.html` (sửa): bỏ nút chạy, pipeline 7 stage theo §13, thanh tiến độ task, cột Sessions, panel artifact và phiên liên quan. Ghi chú "Read from specs/* and agent sessions".
- `mockups/shell.js`: mục sidebar `sessions`, `DETAIL.session`, mục palette, hộp xác nhận `installHooks`, tooltip `rules_source`, `rules_mcp`, `rules_files`, `rules_none`, `locked_edit`, `managed_edit`, `inferred_session`, `hook_health`, `spec_stage`, `sessions` (EN/VI).
- `agents.html` và `agent-console.html` giữ nguyên, ngoài phạm vi Phase 1.
