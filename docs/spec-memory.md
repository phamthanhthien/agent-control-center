# ACC — Spec: Trí nhớ dài hạn (Memory layer)

> Trạng thái: Draft v0.2 · 27/11/2026 · Owner: Thiên · Người viết: AC Center
> Liên quan: `docs/spec-handoff.md` (bàn giao theo mạch việc), `docs/spec-phase1.md` (§8.5 nội dung phiên, §9 ingest, §10 hook), MCP server `@acc/mcp`.
> Tham khảo: [agentmemory](https://github.com/rohitg00/agentmemory) (capture → nén → tìm kiếm → inject, decay, versioning).

## 0. Tóm tắt

Bàn giao (handoff) giữ **trạng thái ngắn hạn** của một mạch việc: đang làm gì, dở ở đâu. Nó không giữ được **kiến thức dài hạn**: quyết định kiến trúc, cách đã sửa một lỗi, quy ước của team, hiểu biết về hệ thống. Kiến thức này hiện nằm rải rác trong lịch sử chat của nhiều tài khoản, nhiều tool, và mất sau 30 ngày lưu nội dung phiên.

Spec này biến kho dữ liệu ACC thành **trí nhớ dài hạn dùng chung**: ACC tự rút ra các mục trí nhớ từ phiên, lưu với nguồn gốc, độ tin cậy và phiên bản, rồi tự nạp những mục liên quan vào phiên mới của bất kỳ tool nào. Anh có một trang quản lý đầy đủ: xem, thêm, import, sửa, xoá, ghim, duyệt, export, và biết mục nào đã được nạp vào phiên nào, lúc nào.

Bàn giao và trí nhớ **bổ sung cho nhau**, không thay nhau: bàn giao trả lời "đang ở đâu", trí nhớ trả lời "đã biết gì".

## 1. Mục tiêu và không làm

### 1.1 Mục tiêu
- M-G1. Phiên mới, ở bất kỳ tool/tài khoản nào, biết các quyết định, cách sửa lỗi, quy ước và hiểu biết hệ thống liên quan mà anh không phải nhắc lại.
- M-G2. Kiến thức dùng chung giữa các repo (eshop VN, eshop global, seller center, ACC) vì chúng chia sẻ hệ thống; ưu tiên kiến thức của repo đang làm.
- M-G3. Mọi bước chạy tự động (ghi nhận, rút trích, duyệt theo loại, nạp vào phiên); anh chỉ can thiệp khi muốn.
- M-G4. Anh kiểm soát hoàn toàn: xem nguồn gốc, lịch sử nạp, sửa có phiên bản, xoá, export.
- M-G5. Chỉ trên máy, che secret, tắt được theo repo.

### 1.2 Không làm (đợt này)
- Đồng bộ trí nhớ giữa nhiều máy hoặc chia sẻ cho người khác trong team (Phase 2, Team Center).
- Gửi dữ liệu ra dịch vụ ngoài ngoài các CLI agent anh đã cài (Kiro CLI, Cursor CLI). Embedding chạy local (§6.5).
- Tự sửa rule/skill trong repo. "Đưa lên thành rule/skill" chỉ tạo đề xuất, anh duyệt (§8.6).

## 2. Khái niệm

- **Mục trí nhớ (memory):** một câu tự đủ nghĩa, đọc một mình vẫn hiểu (không dùng "nó", "cái này"), ≤ 300 ký tự, kèm:
  - **Loại:** `decision` (quyết định), `fix` (cách sửa lỗi), `convention` (quy ước), `lesson` (bài học), `fact` (hiểu biết hệ thống).
  - **Phạm vi:** `global` (mọi repo) hoặc `repo` (chỉ một repo). Luôn ghi **repo gốc** nơi nó sinh ra.
  - **Nguồn:** phiên + lượt sinh ra nó (một hoặc nhiều), cách sinh (`auto-rule`, `llm`, `agent` qua `memory_save`, `user`, `import`).
  - **Thực thể:** package, file, module, service, API… nó nhắc tới (dùng cho đồ thị, §7).
  - **Trạng thái:** `active` (đã duyệt), `pending` (chưa xác nhận), `archived` (phai nhạt / ẩn), `superseded` (bị phiên bản mới thay), `forgotten` (đã xoá, chờ purge).
  - **Điểm:** `confidence` (0–1, độ tin), `strength` (0–1, độ "nhớ", giảm theo thời gian, tăng khi được dùng), `count` (số phiên gặp lại), `pinned`.
- **Hồ sơ project (profile):** bản tóm tắt ngắn mỗi repo (stack, cấu trúc, lệnh build/test, quy ước chính, liên kết với repo khác), tự sinh và cập nhật.
- **Đồ thị (graph):** thực thể và quan hệ giữa chúng (repo → package → module; memory → thực thể), §7.
- **Nạp (recall/inject):** đưa các mục liên quan vào ngữ cảnh phiên, qua hook đầu phiên hoặc khi agent gọi `memory_search`. Mọi lần nạp đều được ghi log.

## 3. User stories

- US-M1. Tuần trước ở `shop-web` agent đã tìm ra cách sửa lỗi hydration của Apollo. Hôm nay ở `shop-web-global` (tài khoản khác, tool khác) gặp lỗi tương tự: agent nhận được mục `fix` đó ngay đầu phiên hoặc khi gọi `memory_search`.
- US-M2. Anh chốt "eshop dùng TanStack Query cho client state, không thêm Redux" trong một phiên. Mục `decision` vào hàng chờ, anh duyệt một lần, sau đó mọi repo đều biết.
- US-M3. Anh mở trang Memory, lọc repo `admin-portal`, thấy một mục sai, sửa câu; ACC giữ phiên bản cũ, phiên sau nạp bản mới.
- US-M4. Anh vào chi tiết một phiên, thấy mục *Memory đã nạp*: 6 mục, nạp lúc 09:12 qua hook đầu phiên, 2 mục nạp thêm lúc 09:40 khi agent tìm kiếm.
- US-M5. Anh import `AGENTS.md` và các rule hiện có thành trí nhớ; export toàn bộ ra JSON để backup.
- US-M6. Một mục `lesson` lặp lại ở 3 phiên; ACC đề xuất đưa lên thành rule, anh bấm duyệt và ACC sync rule ra Kiro/Cursor.

## 4. Ghi nhận và rút trích

### 4.1 Nguồn dữ liệu
Dùng dữ liệu ACC đã có (agent_sessions, agent_events: prompt, tool call, shell exec + exit code, file edit, turn start/stop/error). Không thêm hook capture mới.

### 4.2 Khi nào chạy
- Khi **phiên kết thúc** (`session.end`, hoặc phiên bị ngắt theo định nghĩa ở spec-handoff §2), **hoặc** khi phiên đang chạy đã có **~1 giờ dữ liệu mới** chưa xử lý — điều kiện nào tới trước.
- Bỏ qua phiên **< 3 lượt**.
- **Chỉ xử lý phần mới** từ lần chạy trước (`memory_extract_runs.last_event_id` theo phiên).
- Kích hoạt bằng `acc handoff tick` sẵn có (hook cuối lượt) và lúc ingest; không cần LaunchAgent. Chạy nền, tách tiến trình, không bao giờ làm chậm hook (hook vẫn exit 0, ≤ 2 KB).

### 4.3 Hai tầng rút trích
1. **Tầng luật (không LLM, luôn bật):**
   - `fix`: lệnh lỗi (exit ≠ 0) → có file edit → cùng lệnh chạy lại pass. Sinh câu từ lệnh, lỗi đầu tiên (đã che secret) và file đã sửa. Đây là "fix có bằng chứng pass/fail".
   - `fact`: đọc từ code/config của repo (package.json, turbo.json, tsconfig, lệnh scripts, framework) — phục vụ cả hồ sơ project.
   - Agent gọi `memory_save`, hoặc anh nói rõ "ghi nhớ…/remember…" trong prompt → mục với nguồn `agent`/`user`.
2. **Tầng LLM (mặc định bật, chạy trên máy):**
   - **Phiên của tool nào thì dùng CLI của tool đó:** phiên Cursor (IDE/CLI) → `cursor-agent -p`; phiên Kiro (IDE/CLI) → `kiro-cli chat --no-interactive`. Chỉ dùng Cursor thì toàn bộ chạy bằng Cursor.
   - Máy không có CLI của tool đó → chỉ chạy tầng luật cho phiên đó. Settings cho phép ghi đè (ép một tool cho tất cả, ví dụ khi tool kia sắp hết credit) hoặc tắt.
   - Việc không thuộc phiên nào (mâu thuẫn, hồ sơ project) dùng tool của phiên gần nhất trong repo đó.
   - Đầu vào: bản nén của phần phiên mới (prompt của anh, tóm tắt tool call, lệnh lỗi/pass, file đổi), đã che secret, ≤ 8 KB.
   - Đầu ra: JSON `[{text, type, scope_hint, entities[], evidence_turns[], confidence}]`, tối đa 8 mục mỗi lần. ACC kiểm tra schema; sai thì bỏ, ghi lỗi vào `memory_extract_runs`.
   - Lệnh gọi (đã kiểm chứng ở §15): Kiro `kiro-cli chat --no-interactive --trust-tools= --wrap never`, Cursor `cursor-agent -p --mode ask --trust`, chạy ở thư mục rỗng ngoài repo; `confidence` do LLM trả bị ACC chặn ở 0.7.
- Giới hạn: tối đa 1 lần chạy LLM đồng thời, mặc định ≤ 20 lần/ngày **mỗi tool** (chỉnh được), vì mỗi lần (~3–4K token) tốn credit của tool đó.

### 4.4 Gộp trùng và mâu thuẫn
- Mục mới được so với mục cũ cùng loại bằng FTS (BM25) + thực thể chung. Giống (cùng ý) → **gộp**: thêm nguồn, `count + 1`, tăng `strength`, không tạo mục mới.
- Ứng viên được lọc trước bằng FTS + vector (nếu có) + thực thể chung; chỉ các cặp này mới xét tiếp.
- **ACC tự xử lý (không LLM):**
  - Gần như y hệt (độ giống rất cao) → gộp.
  - File/package mà mục nhắc tới không còn trong repo → đánh dấu `stale`, vào hàng chờ xem lại.
  - Cùng chủ đề/thực thể, phân cực ngược rõ ràng (dùng/bỏ, bật/tắt, nên/không nên cùng đối tượng) → mục mới `pending` nhãn **mâu thuẫn**.
- **LLM xử lý** (CLI theo §4.3): cùng thực thể/chủ đề nhưng diễn đạt khác; không rõ là bổ sung hay thay thế; mục global va với mục repo. LLM trả `duplicate | supplement | replace | unrelated`: duplicate → gộp; supplement → giữ cả hai, nối liên kết; replace → mục mới `pending` nhãn mâu thuẫn; unrelated → bỏ qua.
- Không bao giờ tự ghi đè: khi anh duyệt mục mới, mục cũ thành `superseded` (giữ trong chuỗi phiên bản).
- LLM bị tắt hoặc hết hạn mức ngày → các cặp cần LLM vào hàng chờ "cần xem", không đoán.

## 5. Duyệt, độ tin cậy, phai nhạt

### 5.1 Tự duyệt theo loại
| Tự duyệt (`active`) | Chờ xác nhận (`pending`) |
|---|---|
| `fix` có bằng chứng pass/fail | `decision` và `convention` phạm vi global |
| `fact` đọc từ code/config | `lesson` do LLM suy ra |
| `memory_save` của agent, hoặc anh nói rõ "ghi nhớ" | Mục mâu thuẫn với mục đang `active` |
| Mục bất kỳ gặp lại ở ≥ 2 phiên khác nhau | `decision`/`convention` phạm vi repo do LLM suy ra lần đầu |

- Mục `pending` **không được nạp** vào khối đầu phiên, `resume_context` và `memory_search` khi bật "Only inject confirmed memories" (mặc định bật, cột `confirmed_only` của `memory_settings`, CLI `acc memory confirmed-only on|off`). Tắt công tắc thì `pending` được nạp lại, có nhãn `(chưa xác nhận)`, xếp sau mục `active`. `memory_search` nhận `includePending` để lấy cả mục chờ.
- `pending` không được đụng tới (không duyệt, không nạp, không gặp lại) **14 ngày** → `archived` (ẩn, khôi phục được).
- Dashboard có hàng chờ duyệt: duyệt / sửa rồi duyệt / bỏ, chọn nhiều cùng lúc.

### 5.2 Độ tin cậy (`confidence`)
Giá trị ban đầu theo nguồn: `user` 1.0 · `agent` (memory_save) 0.9 · `auto-rule` fix có bằng chứng 0.85 · `fact` từ code 0.9 · `import` 0.8 · `llm` lấy giá trị LLM trả về, chặn trên 0.7. Gặp lại ở phiên khác +0.1 (tối đa 0.95 nếu không phải `user`). Anh duyệt → tối thiểu 0.9.

### 5.3 Phai nhạt (`strength`)
- `decision`, `convention`, `fact`: **không phai**. Chỉ rời khỏi trạng thái active khi bị phiên bản mới thay hoặc bị đánh dấu `stale`.
- `fix`, `lesson`: phai chậm, `strength = exp(-Δt / half_life)` với half-life **1 năm**, tính từ lần dùng gần nhất (nạp hoặc gặp lại). Mỗi lần được nạp mà không bị phản bác → làm mới mốc.
- Mục **ghim** không bao giờ phai.
- `strength < 0.1` → `archived`. **Không bao giờ tự xoá**; strength chỉ ảnh hưởng xếp hạng và việc ẩn.
- Mục có `fact` mà file/package nó nhắc tới đã biến mất khỏi repo → đánh dấu `stale`, vào hàng chờ xem lại.

### 5.4 Phiên bản
Mọi lần sửa (của anh, của agent, do gộp/thay thế) tạo một bản ghi trong `memory_versions` (text cũ, ai sửa, lúc nào, lý do). Xem diff, khôi phục bản cũ bất kỳ.

## 6. Nạp vào phiên (recall & inject)

### 6.1 Tự nạp đầu phiên
- Dùng chung đường inject của handoff (spec-handoff §6): Kiro `agentSpawn`/IDE `SessionStart`, Cursor CLI `sessionStart`, Cursor IDE `beforeSubmitPrompt` (một lần mỗi conversation, file `~/.acc/inject-seen/`).
- Khối nạp theo thứ tự: **handoff (≤ 2 KB, giữ nguyên)** → **hồ sơ project (≤ 0,5 KB)** → **trí nhớ (≤ 1,5 KB, tối đa 8 mục)**. Tổng ≤ 4 KB (~1.000 token). Hết ngân sách thì cắt từ cuối.
- Định dạng: `[ACC memory · <repo> · 6 mục]` rồi mỗi mục một dòng `- (fix) … [mem:01J…]`, mục chưa duyệt (chỉ khi tắt confirmed-only) có `(chưa xác nhận)`.
- Bật sẵn cho 4 repo chính như handoff; tắt được theo repo.

### 6.2 Xếp hạng
`score = tìm kiếm 0.4 + cùng repo 0.25 + thực thể trùng 0.15 + confidence 0.1 + strength 0.1`, ghim luôn lên đầu, `pending` × 0.7. Điểm tìm kiếm = trộn BM25 và vector (reciprocal rank fusion); thiếu vector thì chỉ BM25.
Truy vấn đầu phiên = repo + nhánh + mục tiêu và file trong handoff + prompt đầu (khi có, ví dụ Cursor `beforeSubmitPrompt`).

### 6.3 Agent chủ động tìm
MCP `memory_search(query, repo?, type?, limit?)` trả các mục kèm id, loại, độ tin, nguồn. Rule always-on `session-handoff` thêm một dòng: "Khi gặp lỗi, sắp quyết định kiến trúc, hoặc làm ở vùng code lạ, gọi `memory_search` trước; khi chốt quyết định hoặc sửa xong lỗi khó, gọi `memory_save`."

### 6.5 Tìm kiếm ngữ nghĩa (vector, local)
- Embedding chạy trên máy bằng model nhỏ (mặc định `multilingual-e5-small` q8, ~135 MB, vì trí nhớ lẫn Việt/Anh; tuỳ chọn `all-MiniLM-L6-v2` ~24 MB chỉ tốt cho tiếng Anh; tải một lần vào `~/.acc/models/`, xem §15), lưu bằng `sqlite-vec`. Không tốn credit, không gửi dữ liệu ra ngoài.
- Embed mỗi mục khi tạo/sửa (và thực thể), chạy nền, không chạy trong hook.
- Bật mặc định. Không nạp được `sqlite-vec` hoặc model trên máy/OS nào thì tự quay về BM25 + đồ thị, ghi cảnh báo trên Settings, không lỗi.
- Dùng cho: xếp hạng (§6.2), `memory_search`, lọc cặp gộp trùng/mâu thuẫn (§4.4), "mục liên quan".

### 6.4 Log nạp
Mỗi lần nạp ghi `memory_recalls`: memory, phiên, lúc nào, đường nạp (`hook-start`, `hook-prompt`, `mcp-search`, `resume_context`), thứ hạng, điểm. Đây là nguồn cho "lúc nào thông tin nào được nạp vào".

## 7. Đồ thị và hồ sơ project

### 7.1 Đồ thị (deterministic)
- **Từ code (không LLM):** repo → package (workspace) → module/thư mục chính; phụ thuộc giữa package nội bộ (package.json); package chung giữa các repo (ví dụ cùng dùng một design system hay SDK) → cạnh nối repo với repo.
- **Từ trí nhớ:** thực thể trong mục (LLM trích hoặc khớp tên file/package có thật) → cạnh `memory —mentions→ entity`.
- Quét lại khi lockfile/package.json đổi hoặc mỗi ngày một lần, khi có hoạt động trong repo.
- Dùng cho: xếp hạng (§6.2), gợi ý "mục liên quan", trang đồ thị trên dashboard.

### 7.2 Hồ sơ project
- Mỗi repo một hồ sơ ≤ 0,5 KB: stack và phiên bản chính, cấu trúc monorepo, lệnh build/test/lint, quy ước chính (từ trí nhớ `convention` active), repo liên quan (từ đồ thị).
- Phần từ code tự sinh; phần tóm tắt do LLM viết lại khi có ≥ 5 mục mới hoặc mỗi tuần. Anh sửa được, bản sửa tay được giữ và đánh dấu.

## 8. Quản lý trí nhớ (dashboard + CLI)

### 8.1 Bố cục
- **Trang `/memory` (quản lý chung):** mặc định mọi repo. Bộ lọc: repo, phạm vi (global/repo), loại, trạng thái, nguồn, tool, ghim, khoảng thời gian; ô tìm kiếm full-text. Tab: *Tất cả*, *Chờ duyệt*, *Lưu trữ*, *Đồ thị*, *Log nạp*.
- **Trang repo › tab Memory:** đúng những gì agent thấy khi làm ở repo đó (mục của repo + mục global), hồ sơ project, mục nạp gần đây. Xem và sửa nhanh, không phải kho riêng.
- **Chi tiết phiên › Memory đã nạp** và **Memory sinh ra từ phiên này**.
- **Chi tiết mục:** text, loại, phạm vi, điểm, nguồn (link phiên/lượt; sau 30 ngày link mất nhưng mục còn, ghi "phiên đã hết hạn lưu"), chuỗi phiên bản + diff, mục liên quan, lịch sử nạp.

### 8.2 Thao tác
Thêm tay · sửa (tạo phiên bản) · khôi phục phiên bản · duyệt/bỏ · ghim/bỏ ghim · đổi phạm vi (global ↔ repo) · đổi loại · lưu trữ/khôi phục · quên (xoá) · gộp hai mục · thao tác hàng loạt.

### 8.3 Import
- Markdown (mỗi gạch đầu dòng một mục), JSON (định dạng export của ACC), `AGENTS.md` và rule/steering hiện có của repo, file export của agentmemory.
- Xem trước trước khi nhập, gộp trùng như §4.4, nguồn `import`, chọn phạm vi mặc định.

### 8.4 Export
JSON (đầy đủ: phiên bản, nguồn, điểm) hoặc Markdown (dễ đọc), toàn bộ hoặc theo repo / bộ lọc hiện tại.

### 8.5 Quên
"Quên" chuyển `forgotten`: không nạp, ẩn; purge vĩnh viễn sau 30 ngày (hoàn tác được trong thời gian đó). Có tuỳ chọn "xoá ngay vĩnh viễn" (xoá luôn phiên bản và log nạp của mục).

### 8.6 Đưa lên thành rule/skill
Mục `convention`/`lesson` active, `count ≥ 3` → ACC đề xuất. Anh duyệt → ACC tạo rule (shared rule của ACC, sync ra Kiro/Cursor như rule hiện có) hoặc bản nháp skill, mục trí nhớ liên kết tới rule đó và không nạp riêng nữa. Thực hiện hướng §13 của spec-handoff.

### 8.7 CLI và MCP
| Lệnh | Mô tả |
|---|---|
| `acc memory list [--repo] [--type] [--status]` | Liệt kê |
| `acc memory search <q>` | Tìm như agent thấy |
| `acc memory add "<text>" --type --scope` | Thêm tay |
| `acc memory edit <id>` · `approve <id>` · `pin <id>` · `forget <id>` | Sửa, duyệt, ghim, quên |
| `acc memory import <file> [--format]` · `export [--repo] [--format]` | Import/export |
| `acc memory sources backfill [--dry-run]` | Gán session cho nguồn của memory do agent lưu (`memory_save`) mà chưa có session, bằng cách ghép với lệnh gọi MCP cùng cửa sổ thời gian (như gán recall) |
| `acc memory extract [--session]` | Rút trích ngay (thường không cần) |
| `acc memory on\|off [--workspace]` · `inject on\|off` · `llm kiro\|cursor\|off` | Công tắc |

MCP: `memory_search`, `memory_save`, `memory_forget` (chỉ mục do agent tạo trong cùng phiên; mục khác thì đánh dấu đề xuất xoá cho anh duyệt). `resume_context` trả thêm hồ sơ project + top trí nhớ.

## 9. Dữ liệu

- `memories`: `id (ulid), text, type, scope, origin_workspace, status, confidence, strength, count, pinned, stale, last_used_at, created_at, updated_at, superseded_by`.
- `memory_versions`: `memory_id, version, text, type, scope, changed_by (user|agent|merge|llm), reason, created_at`.
- `memory_sources`: `memory_id, session_id, turn_index, event_id, method, created_at` (giữ dòng khi phiên bị xoá, session_id thành null + `expired=1`).
- `memory_recalls`: `memory_id, session_id, path, rank, score, created_at`.
- `memory_fts` (FTS5 trên `text` + thực thể).
- `memory_vectors` (`sqlite-vec`: `memory_id, model, dim, embedding, updated_at`; đổi model thì embed lại nền).
- `memory_entities` (`id, kind, name, workspace`), `memory_edges` (`src, dst, kind`), `memory_entity_links` (`memory_id, entity_id`).
- `project_profiles`: `workspace, auto_json, summary, manual_summary, updated_at`.
- `memory_extract_runs`: `session_id, last_event_id, method, status, error, created_at`.
- `memory_settings`: theo workspace (`enabled, inject, llm_provider, daily_llm_limit`).
- Không lưu file nào vào repo. Tất cả trong `~/.acc/acc.db` (0600). Trí nhớ **không** theo hạn 30 ngày của nội dung phiên; log nạp giữ 90 ngày.

## 10. Riêng tư
- Chỉ trên máy. Che secret như spec-phase1 §8.5 **trước** khi gửi cho LLM và trước khi ghi. Đoạn nằm trong `<private>…</private>` trong prompt bị bỏ qua.
- Repo tắt nội dung phiên → chỉ rút trích tầng luật từ metadata (lệnh, exit code, file), không gửi prompt cho LLM.
- Repo tắt memory → không rút trích, không nạp; mục global sinh từ repo khác vẫn **không** nạp vào repo này.
- Redact mode trên dashboard ẩn text mục trí nhớ.

## 11. Kế hoạch (brief cho Kiro CLI, chạy nối tiếp, không push)

- **M0 — Kiểm chứng (½ ngày):** `node:sqlite` của bản Node đang dùng có FTS5 không (nếu không: dùng bảng token + BM25 tự tính); `node:sqlite` có nạp được extension `sqlite-vec` và model embedding chạy được trên Node 26 ở macOS + Windows (CI) không; `kiro-cli chat --no-interactive` và `cursor-agent -p` trả JSON ổn định không, tốn bao lâu; Cursor `beforeSubmitPrompt` còn chỗ cho khối memory trong cùng `additional_context`. Kết quả: §15.
- **M1 — Lưu trữ + quản lý:** bảng, migration, FTS, phiên bản, CLI `acc memory`, MCP `memory_search/save/forget`, import/export, trang `/memory` (danh sách, lọc, chi tiết, sửa, duyệt, ghim, quên), tab Memory ở trang repo.
- **M2 — Rút trích:** tầng luật, tầng LLM, gộp trùng, mâu thuẫn, tự duyệt theo loại, hàng chờ, decay, archive, kích hoạt qua tick.
- **M3 — Nạp:** xếp hạng, khối inject chung với handoff, log nạp, mục *Memory đã nạp* trên phiên, cập nhật rule `session-handoff`, `resume_context`.
- **M4 — Đồ thị + hồ sơ:** quét code, thực thể từ trí nhớ, hồ sơ project, tab Đồ thị, đề xuất rule/skill (§8.6).
- **M5 — Vector:** model local, `memory_vectors`, embed nền, trộn điểm, dùng cho lọc mâu thuẫn; fallback BM25.

Mỗi milestone: test (unit + integration với DB tạm), `pnpm build && pnpm lint && pnpm test` pass, commit theo Conventional Commits, viết `report.md`.

## 12. Nghiệm thu
1. US-M1: mục `fix` từ repo A được nạp ở phiên đầu tiên của repo B có lỗi liên quan (qua hook hoặc `memory_search`), log nạp ghi lại.
2. US-M2: quyết định global vào hàng chờ, duyệt một lần, phiên mới ở 2 repo khác đều nhận.
3. Sửa một mục → có phiên bản cũ, diff, khôi phục được; phiên sau nạp bản mới.
4. Quên một mục → không còn trong inject, `memory_search`, export; purge sau 30 ngày.
5. Import `AGENTS.md` của một repo → các mục xuất hiện, không trùng khi import lại; export JSON → import lại trên DB trống ra cùng dữ liệu.
6. Hook đầu phiên vẫn exit 0, tổng output ≤ 4 KB, thời gian thêm ≤ 150 ms so với chỉ handoff.
7. Không secret mẫu nào trong `memories`, `memory_versions`, đầu vào LLM (log) hay output hook.
8. Phiên < 3 lượt không tạo mục; chạy rút trích hai lần liên tiếp không tạo mục trùng.

## 13. Mặc định (anh đổi được)
- Ngân sách nạp: handoff 2 KB + hồ sơ 0,5 KB + trí nhớ 1,5 KB, tối đa 8 mục, ~1.000 token, chỉ một lần mỗi phiên (§6.1). Có thể hạ trí nhớ xuống 1 KB.
- Hạn mức LLM: ≤ 20 lần/ngày mỗi tool (§4.3).
- Quên: chờ 30 ngày rồi purge; log nạp giữ 90 ngày (§8.5, §9).
- Ngưỡng đề xuất rule/skill: gặp ở ≥ 3 phiên (§8.6).
- Agent chỉ được tự quên mục nó tạo trong cùng phiên (§8.7).

## 14. Đã chốt (27/11/2026)
- Q1. Mục trí nhớ = một câu tự đủ nghĩa + loại (decision, fix, convention, lesson, fact) + nguồn phiên/lượt; trùng thì gộp và tăng count.
- Q2. Phạm vi **global** cho mọi repo, mỗi mục gắn repo gốc; nạp ưu tiên cùng repo.
- Q3. Rút trích khi **hết phiên hoặc sau ~1 giờ dữ liệu mới**, điều kiện nào tới trước; bỏ phiên < 3 lượt; chỉ xử lý phần mới.
- Q4. Trí nhớ link về phiên/lượt nguồn; sống qua hạn 30 ngày của nội dung phiên (chỉ mất link).
- Q5. **Tự duyệt theo loại** (§5.1); mục chờ vẫn nạp với nhãn "chưa xác nhận"; chờ 14 ngày không đụng thì ẩn.
- Q6. Mượn từ agentmemory: độ tin cậy, phai nhạt, phiên bản/thay thế. Đồ thị và hồ sơ project làm luôn trong v1.
- Q7. Quản lý đầy đủ: log nạp, thêm/import, sửa có phiên bản, quên, ghim, đổi phạm vi, duyệt, export, đưa lên rule/skill.
- Q8. Rút trích bằng **CLI của chính tool** tạo phiên (Cursor → `cursor-agent`, Kiro → `kiro-cli`); thiếu CLI thì chỉ tầng luật; ghi đè được.
- Q9. Phai nhạt: decision/convention/fact **không phai**; fix/lesson half-life **1 năm**; ghim không phai; không bao giờ tự xoá.
- Q10. Mâu thuẫn: ACC tự xử lý ca rõ ràng, LLM xử lý ca mơ hồ (§4.4); không bao giờ tự ghi đè.
- Q11. Quên: ẩn ngay, purge sau 30 ngày, có xoá vĩnh viễn ngay.
- Q12. Vector/RAG local (`sqlite-vec`) **làm trong v1** ở M5, bật mặc định, tự fallback BM25.
- Q13. Một trang Memory chung có bộ lọc repo; trang repo có tab Memory hiện đúng những gì agent thấy ở repo đó.

## 15. Kết quả M0 (27/11)

Chi tiết, lệnh và số đo: `.agents/tasks/acc-memory-m0/report.md`. Đo trên macOS arm64, Node 26.13. **Windows chưa chạy thử** (chỉ đọc metadata gói).

- **FTS5: có**, kèm `bm25()` và tokenizer `unicode61 remove_diacritics 2` (khớp `loi` với `lỗi`). `node:sqlite` **không có FTS5 ở Node 22.13 đến 22.15**, có từ **22.16**. CI dùng `.nvmrc` = 22 nên lấy 22.x mới nhất (có FTS5). Quyết định: nâng `engines` và README lên `>=22.16.0` (làm ở M1), thêm kiểm tra lúc chạy (`CREATE VIRTUAL TABLE temp.x USING fts5`), không làm bảng token + BM25 tự tính.
- **sqlite-vec: dùng gói npm `sqlite-vec` 0.1.9.** Có sẵn binary: `sqlite-vec-darwin-arm64`, `-darwin-x64`, `-linux-x64`, `-linux-arm64`, `-windows-x64`. Nạp được bằng `new DatabaseSync(path, { allowExtension: true })` rồi `sqliteVec.load(db)`. KNN k=10 trên 1.000 vector 384 chiều: p50 0,09 ms, p95 0,13 ms.
- **Model embedding: `multilingual-e5-small` q8** qua `@huggingface/transformers` (ONNX CPU), 135 MB trên đĩa, tải nguội 0,6 s (cache nóng), 3,5 ms mỗi lần embed, 384 chiều, tiền tố `query: ` / `passage: `. Thử 5 cặp Việt/Anh: e5 đúng 4/5, MiniLM và bge-small 3/5 (đều sai tiếng Việt). Cặp "lỗi hydration" ↔ "SSR mismatch" **không model nào đạt** (e5 xếp hạng 2, sát đáp án), nên không hứa vector tự bắc được cầu này; dựa thêm BM25 và thực thể. `all-MiniLM-L6-v2` (24 MB) là lựa chọn nhẹ chỉ cho tiếng Anh. Tải model qua mạng công ty có TLS inspection lỗi `SELF_SIGNED_CERT_IN_CHAIN`; cần `NODE_USE_SYSTEM_CA=1`, ACC phải báo lỗi trên Settings và rơi về BM25.
- **Extractor CLI:** Kiro `kiro-cli chat --no-interactive --trust-tools= --wrap never "<prompt>"`: 4/4 lần ra JSON hợp lệ nguyên stdout, 15,5 đến 16,7 s, ~2 KB. Cursor `cursor-agent -p --mode ask --trust "<prompt>"`: 1/1 hợp lệ, 36 s. Không có lớp bọc hay markdown fence, nhưng vẫn parse khoan dung (bỏ ANSI, lấy từ `[` đầu đến `]` cuối, kiểm schema). Chạy ở thư mục rỗng ngoài repo. Cursor trả `confidence` 0,9, ACC phải chặn ở 0,7 (§5.2). Dùng `--trust-tools=` thay `--trust-all-tools` vì extractor không cần tool. Phát hiện CLI: `command -v` rồi `kiro-cli whoami` / `cursor-agent status` (in "Logged in"); mã thoát khi chưa đăng nhập chưa đo.
- **Ngân sách nạp ~4 KB:** Kiro CLI `agentSpawn` đưa đủ 4.007 byte vào model (thử qua pty). Cursor IDE `beforeSubmitPrompt`: đọc workbench, `additional_context` là trường `string` protobuf, không thấy cắt ở phía client; chưa chạy thử 4 KB thật. Kiro IDE `SessionStart`: chưa chạy. **Giới hạn thật đang nằm trong code ACC:** `INJECT_MAX_BYTES = 2048` trong `packages/hooks-runtime/src/hot/handoff.ts` cắt cả đầu ra; M3 phải đổi thành khối 4 KB (handoff 2 KB + hồ sơ 0,5 KB + memory 1,5 KB, tính cả phần bọc JSON).
- **Độ trễ hook** (`acc-hook.mjs`, 20 lần): kiro `agentSpawn` p50 51 ms / p95 114 ms; cursor `sessionStart` 47 / 54 ms; cursor `beforeSubmitPrompt` 44 / 101 ms; hook không inject 42 / 48 ms; `node -e 0` 33 / 42 ms. Inject handoff tốn thêm ~2 đến 9 ms. Để giữ "+≤ 150 ms" ở M3: **không embed và không tìm vector trong hook**; khối memory được tính sẵn nền (cùng đường với `acc handoff tick`), hook chỉ đọc.
- **Chưa làm / để lại:** chạy Windows (nạp `vec0.dll`, ONNX, FTS5) trong CI ở M1/M5; thử chèn 4 KB thật ở Cursor IDE và Kiro IDE; bộ kiểm tra truy hồi 30 đến 50 cặp Việt/Anh từ memory thật trước khi chốt model.
