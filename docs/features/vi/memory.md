---
title: Trí nhớ dài hạn
order: 8
icon: db
summary: Trí nhớ dài hạn của ACC: rút trích từ phiên, duyệt, tìm kiếm, nạp vào phiên mới, đồ thị, hồ sơ project và mọi lệnh `acc memory`.
---

# Trí nhớ dài hạn

Trí nhớ lưu quyết định, cách sửa lỗi, quy ước, bài học và hiểu biết về hệ thống mà ACC rút ra từ các phiên agent. Mọi thứ nằm trong `~/.acc/acc.db`, chỉ trên máy này. Bàn giao ([Handoff](./handoff.md)) trả lời "đang làm đến đâu", trí nhớ trả lời "đã biết gì". Trang này mô tả đúng những gì code đang làm.

## Mục trí nhớ, loại và trạng thái

Mô tả: một mục là một câu tự đủ nghĩa, tối đa 300 ký tự (`MEMORY_TEXT_MAX`). Mỗi mục có loại, phạm vi, trạng thái, `confidence`, `strength`, số lần gặp lại (`count`), cờ ghim, cờ `stale` và cờ `conflict`.

- Loại: `decision`, `fix`, `convention`, `lesson`, `fact`.
- Phạm vi: `global` (mọi repo) hoặc `repo` (một repo). Mục luôn ghi repo gốc nơi nó sinh ra.
- Nguồn tạo mục (`originMethod`): `user`, `agent` (qua `memory_save`), `auto-rule`, `llm`, `import`, `home` (chia sẻ qua home repo).
- Trạng thái: `active` (đã xác nhận), `pending` (chưa xác nhận), `archived` (ẩn, khôi phục được), `superseded` (bị mục mới thay), `forgotten` (đã quên, chờ xoá).
- Văn bản được bỏ khối `<private>…</private>` và che secret trước khi lưu.

Trạng thái ban đầu: mục có bằng chứng (fix đã chạy lại pass, fact đọc từ code, lời nói rõ "ghi nhớ…/remember…", `memory_save`) vào `active`. Mục do LLM suy ra không có bằng chứng vào `pending`, và thành `active` khi một phiên thứ hai gặp lại.

- **Mở ở đâu:** [Memory](/memory) trên menu chính.
- **CLI / MCP:** `acc memory list [--repo <id>] [--scope global|repo] [--type t] [--status s|all] [--pinned] [--limit n] [--json]`, `acc memory show <id> [--json]`, `acc memory status`.
- **Cài đặt:** không có. Mặc định `acc memory list` lấy 100 mục.
- **Giới hạn:** id có thể gõ 12 ký tự đầu. `acc memory status` in số mục theo trạng thái, số mục chờ duyệt, số cặp cần so sánh và công tắc từng repo.

## Thêm, sửa, duyệt, ghim, gộp

Mô tả: quản lý từng mục bằng tay. Thêm mục mới, sửa câu (mỗi lần sửa tạo một phiên bản), duyệt hoặc bỏ mục chờ, lưu trữ, khôi phục, ghim. Gộp hai mục: mục gộp giữ nguồn và số lần gặp, mục kia thành `superseded`.

- **Mở ở đâu:** [Memory](/memory), nút **Add memory** và các nút trên từng dòng. Trang chi tiết `/memory/[id]` có form sửa và ô gộp.
- **CLI / MCP:** `acc memory add "<text>" [--type decision|fix|convention|lesson|fact] [--scope global|repo] [--repo <id>] [--pending]`, `acc memory edit <id> [--text "<text>"] [--type t] [--scope s] [--repo <id>]`, `acc memory approve|reject|archive|restore|forget <id>`, `acc memory pin|unpin <id>`, `acc memory merge <keep-id> <fold-id> [--text "<text>"]`. Agent dùng `memory_save`.
- **Cài đặt:** không có.
- **Giới hạn:** `acc memory add` mặc định loại `fact`; phạm vi là `repo` khi chạy trong repo đã đăng ký, `global` nếu không. Phạm vi `repo` cần `--repo` hoặc chạy trong repo. Nếu mục mới mâu thuẫn một mục `active`, nó chờ duyệt; nếu giống một mục đã có, nó được gộp vào mục đó. Trên web có thao tác hàng loạt (duyệt, bỏ, ghim, lưu trữ, quên, khôi phục).

## Rút trích từ phiên

Mô tả: ACC đọc phần mới của phiên kể từ lần chạy trước và tạo mục. Có hai tầng. Tầng luật luôn chạy, không cần mạng: tìm fix có bằng chứng (lệnh lỗi, rồi sửa file, rồi cùng lệnh chạy lại pass), tìm câu "ghi nhớ…/remember…" trong prompt, và đọc fact từ code và cấu hình của repo. Tầng LLM dùng CLI của chính tool đã tạo phiên (Kiro hoặc Cursor), đọc đoạn trích đã che secret tối đa 8 KB, trả tối đa 8 mục, và `confidence` bị chặn ở 0.7.

Một phiên đến hạn khi đã kết thúc hoặc bị ngắt, hoặc khi đã có khoảng một giờ dữ liệu mới. Phiên dưới 3 lượt bị bỏ qua. `tick` và ingest tự khởi động một tiến trình nền `acc memory extract --auto`; hook không bao giờ đợi nó. Tại một thời điểm chỉ một tiến trình chạy (file khoá).

- **Mở ở đâu:** log các lần chạy ở [Memory → Settings](/memory/settings), mục **Extraction log**. Số phiên đang chờ ở thẻ **Memory status** cùng trang.
- **CLI / MCP:** `acc memory extract [--session <id>] [--no-llm] [--llm-cap kiro=n,cursor=n]`, `acc memory runs [--limit n] [--json]`, `acc memory maintain`. `acc sessions import ... --extract [--no-llm] [--llm-cap kiro=10,cursor=5]` rút trích ngay sau khi nhập lịch sử chat.
- **Cài đặt:** `acc memory llm kiro|cursor|off [--repo <id> | --all]` chọn CLI đọc phiên (mặc định theo tool của phiên). Hạn mức mặc định 20 lần gọi LLM mỗi tool mỗi ngày (`DEFAULT_DAILY_LLM_LIMIT`), chỉnh ở Settings → Memory (0 đến 500). Biến môi trường `ACC_NO_MEMORY_EXTRACT` tắt việc tự khởi động nền.
- **Giới hạn:** thiếu CLI, chưa đăng nhập hoặc hết hạn mức thì phiên đó chỉ chạy tầng luật. Lần LLM lỗi hoặc không dùng được không lặp lại cho cùng phiên trong 30 phút. Mỗi lần gọi LLM có timeout 180 giây. Mỗi đợt xử lý tối đa 20 phiên. `--no-llm` chạy tầng luật thôi; `--llm-cap` đặt thêm trần số lần gọi trong riêng lần chạy đó. Hạn mức theo ngày không có lệnh CLI, chỉ chỉnh ở dashboard.

## Backfill

Mô tả: rút trích lại các phiên cũ, mới nhất trước. Dùng sau khi nhập lịch sử chat hoặc khi vừa bật memory cho một repo.

- **Mở ở đâu:** không có (chỉ CLI).
- **CLI / MCP:** `acc memory extract --backfill [--days 30] [--no-llm] [--llm-cap cursor=5]`.
- **Cài đặt:** `--days` mặc định 30. Hạn mức LLM theo ngày vẫn áp dụng.
- **Giới hạn:** kết quả in số phiên đọc, số mục tạo ở tầng luật, số lần gọi LLM, số lỗi, và số phiên còn lại cho ngày sau hoặc do chạm trần. Chỉ đọc phiên còn trong cửa sổ lưu nội dung. Nếu có một lần rút trích khác đang chạy, lệnh trả "another extraction is already running".

## Gán phiên cho nguồn của memory (sources backfill)

Mô tả: ghép những nguồn memory do agent lưu mà chưa có phiên với lệnh `memory_save` đã ghi ra chúng, dùng cùng cửa sổ thời gian với việc gán lượt recall cho phiên. Nhờ đó memory do agent lưu cho thấy đúng phiên đã tạo ra nó.

- **Mở ở đâu:** không có (chỉ CLI).
- **CLI / MCP:** `acc memory sources backfill [--dry-run]`.
- **Cài đặt:** Không có.
- **Giới hạn:** `--dry-run` chỉ in kế hoạch. Kết quả in số nguồn không có phiên, số đã ghép, số bỏ qua và số đã cập nhật, kèm từng cặp nguồn, memory và phiên. Lệnh con khác `backfill` in cách dùng.

## Duyệt bằng LLM

Mô tả: LLM đọc các mục `pending` và gắn thẻ `keep`, `merge`, `rewrite` hoặc `reject`, kèm lý do. Nó không đổi trạng thái nào; bạn quyết định. Mỗi lần gọi xử lý một lô tối đa 25 mục.

- **Mở ở đâu:** [Memory](/memory), tab **To review**, khối **LLM review**. Có lọc theo thẻ, chọn nhiều mục để duyệt hoặc bỏ (**Reject (archive)**), dùng câu viết lại (**Use this text**) và **Merge now**.
- **CLI / MCP:** `acc memory review [--repo <id>] [--dry-run] [--again] [--tool kiro|cursor] [--json]`, `acc memory review apply <id>` (áp dụng câu viết lại hoặc phép gộp mà LLM đề xuất).
- **Cài đặt:** `--tool` ép dùng Kiro hoặc Cursor. Hạn mức riêng cho việc duyệt: `acc memory auto-review ... --limit n`, mặc định 20 lần mỗi tool mỗi ngày.
- **Giới hạn:** `--dry-run` in kế hoạch (số mục, số lần gọi, lượt đã dùng hôm nay) và prompt đầu tiên, không gọi LLM. `--again` duyệt lại cả mục đã có thẻ hiện hành. Nếu bị chặn (hết hạn mức, thiếu CLI), lệnh in lý do. Lệnh dừng giữa chừng sẽ báo số mục còn chưa duyệt.

## Tự duyệt nền

Mô tả: ACC tự chạy duyệt LLM ở nền cho repo nào bật chế độ này. Có bốn giá trị: `off` (tắt), `tag` (chỉ lưu thẻ, mọi mục vẫn `pending`), `apply` (làm theo thẻ), `inherit` (theo công tắc toàn cục). Chế độ `apply`: `keep` thì duyệt, `reject` thì lưu trữ (không xoá), `rewrite` thì áp dụng câu mới rồi duyệt, `merge` thì gộp vào mục đích. Không bao giờ tạo rule hay skill.

- **Mở ở đâu:** [Memory → Settings](/memory/settings), mục **Automatic review of pending memories** (toàn cục) và bảng **Per repo**.
- **CLI / MCP:** `acc memory auto-review off|tag|apply|inherit [--repo <id> | --all] [--limit n]`, `acc memory review --auto` (một lượt ngay; việc `tick` khởi động).
- **Cài đặt:** mặc định `off`. `--limit` là số lần duyệt mỗi tool mỗi ngày (0 đến 1000 ở CLI, 0 đến 500 ở dashboard), mặc định 20. `inherit` chỉ dùng được cho từng repo.
- **Giới hạn:** lượt tự duyệt chỉ chạy cho repo đã bật, khi có việc chờ và tool còn hạn mức; nó cũng dừng khi hết hạn mức rút trích trong ngày. Một lượt đã khởi động không lặp lại trong 10 phút. Chỉ một lượt chạy tại một thời điểm.

## Nạp vào phiên mới và chỉ nạp mục đã xác nhận

Mô tả: khi phiên mới bắt đầu, hook in một khối gồm bàn giao, hồ sơ project và các mục trí nhớ xếp hạng cao nhất. Khối này được tính sẵn ở nền và ghi vào `~/.acc/memory-inject/<repo>/<nhánh>.txt`; hook chỉ đọc file, không chạm SQLite, không tìm kiếm, không embed. Mỗi mục in một dòng `- (loại) nội dung [mem:<12 ký tự đầu của id>]`. Mục `pending` mang nhãn `chưa xác nhận`.

Công tắc **Only inject confirmed memories** (mặc định bật) làm khối đầu phiên, `resume_context` và `memory_search` chỉ trả mục `active`. Tắt đi thì mục `pending` được trả, xếp sau, có nhãn. `memory_search` vẫn lấy được mục chờ bằng `includePending`.

- **Mở ở đâu:** [Memory → Settings](/memory/settings): thẻ **Session-start block** hiện dung lượng từng phần theo repo và công tắc **Only inject confirmed memories**. Công tắc nạp theo repo ở tab Memory của trang repo.
- **CLI / MCP:** `acc memory inject on|off [--repo <id> | --all]`, `acc memory confirmed-only on|off [--repo <id> | --all]`, `acc memory inject show [--repo <id> | --all] [--branch <name>]`, MCP `resume_context` (trả thêm hồ sơ và mục hàng đầu).
- **Cài đặt:** `defaults.inject` trong `acc.config.yaml` (`on` hoặc `off`, mặc định `off`) quyết định cho repo chưa tự đặt. Công tắc của repo thắng công tắc toàn cục (`--all`).
- **Giới hạn:** tổng 4096 byte: bàn giao 2048, hồ sơ 512, trí nhớ 1536 và tối đa 8 mục; vượt thì cắt từ cuối. Khối được làm mới sau mỗi lệnh `acc memory` làm đổi nội dung nó và sau mỗi lần ghi file bàn giao. Tắt memory của repo (`acc memory off`) thì không nạp gì cho repo đó. Repo ở chế độ chỉ dùng project (xem [Chế độ chỉ dùng project](./workspaces.md#chế-độ-chỉ-dùng-project)) chỉ nhận memory của chính nó cộng các memory global đã giữ; `memory_search` và `resume_context` theo cùng quy tắc.

## Tìm kiếm: từ khoá, vector và lai

Mô tả: tìm bằng FTS5 (BM25, bỏ dấu tiếng Việt) và, khi bật, thêm tìm theo nghĩa bằng vector. Một bộ xếp hạng dùng chung cho khối đầu phiên, `memory_search`, `acc memory search` và `resume_context`. Điểm = 0.35 tìm kiếm + 0.20 cùng repo + 0.15 khớp thực thể + 0.10 confidence + 0.10 strength + 0.05 loại + 0.05 độ mới. Mục ghim luôn lên đầu, mục `pending` nhân 0.7, mục chỉ nhắc đường dẫn `<outside>/` nhân 0.6. Mục `archived`, `forgotten`, `superseded` không bao giờ là ứng viên.

Vector dùng model `Xenova/multilingual-e5-small` (384 chiều, khoảng 135 MB, tải một lần vào `~/.acc/models/`) và extension `sqlite-vec`, chạy hoàn toàn trên máy. Khi thiếu model hoặc `sqlite-vec`, hoặc công tắc tắt, tìm kiếm chỉ dùng từ khoá và không báo lỗi.

- **Mở ở đâu:** ô tìm kiếm ở [Memory](/memory). Thẻ **Hybrid search** ở [Memory → Settings](/memory/settings) có công tắc **Use vectors in search** và trạng thái model, `sqlite-vec`, số vector đã lưu và đang chờ.
- **CLI / MCP:** `acc memory search <query> [--repo <id>] [--all] [--type t] [--limit n] [--include-pending] [--json]`, `acc memory embed [--limit n]`, `acc memory vectors on|off|status`, MCP `memory_search`.
- **Cài đặt:** công tắc vector là một công tắc toàn cục, mặc định bật (`acc memory vectors on|off`). `acc memory search` lấy 8 kết quả mặc định.
- **Giới hạn:** việc embed chạy ở nền (`acc memory embed --auto`), không bao giờ trong hook; mặc định `acc memory embed` xử lý tối đa 2000 mục mỗi lần. Lần đầu tải model có thể cần `NODE_USE_SYSTEM_CA=1` trên mạng có kiểm tra TLS; ACC tự đặt biến này khi tải. Một mục vừa tạo hoặc sửa chưa có vector thì tìm kiếm chỉ dùng từ khoá cho mục đó. Ứng viên chỉ theo nghĩa phải đạt cosine tối thiểu 0.82 và tối đa 5 mục. Biến `ACC_NO_MEMORY_EMBED` tắt việc tự khởi động embed.

## Đồ thị

Mô tả: ACC quét code của các repo đã đăng ký (không dùng LLM) để dựng thực thể (repo, package, module, thư viện dùng chung, service) và cạnh giữa chúng, rồi nối mục trí nhớ với thực thể mà nó nhắc tới. Đồ thị phục vụ xếp hạng, "mục liên quan" và hồ sơ project.

- **Mở ở đâu:** [Memory](/memory), tab **Graph** (nút **Scan repos**; bấm vào repo để mở package, vào package để mở module, vào module để xem mục trí nhớ). Tab **Memory** của trang repo có đồ thị riêng của repo đó.
- **CLI / MCP:** `acc memory graph scan [--repo <id>]`, `acc memory graph show [--repo <id>]`.
- **Cài đặt:** không có.
- **Giới hạn:** chỉ quét khi bạn gọi, ACC không tự quét lại theo lockfile hay theo ngày. Đồ thị hiển thị tối đa 600 nút; phần còn lại được lược bớt, chọn một repo để xem đầy đủ. Repo không quét được hiện kèm lý do (`skipped`).

## Hồ sơ project

Mô tả: bản tóm tắt ngắn của repo (stack, cấu trúc, lệnh build/test, repo liên quan), tự sinh khi quét code, tối đa 500 byte. Bạn có thể viết tay; bản viết tay thắng bản tự sinh và được giữ qua các lần quét. Hồ sơ là phần giữa của khối nạp đầu phiên.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **Memory**, khối **Project profile** (**Edit**, **Back to generated**, **Scan code**). Bảng hồ sơ mọi repo ở [Memory](/memory), tab **Graph**.
- **CLI / MCP:** `acc memory profile show|set "<text>"|clear [--repo <id>]`.
- **Cài đặt:** không có.
- **Giới hạn:** chưa có hồ sơ thì chạy `acc memory graph scan`. Khi nạp vào phiên, hồ sơ bị cắt còn 512 byte.

## Đưa lên thành rule hoặc skill

Mô tả: mục `convention`, `decision` hoặc `lesson` xuất hiện ở ít nhất 3 phiên (nguồn, được nạp hoặc được tìm) được gợi ý ở tab **To review**. Chấp nhận thì ACC ghi một bản nháp đã tắt (`enabled: false`) vào `registry/rules/base/<id>.md` hoặc `registry/skills/<id>/SKILL.md`, và liên kết với mục. Mục vẫn `active`; khi bạn bật bản nháp trong Library, mục được lưu trữ để cùng một nội dung không nạp hai lần, và được khôi phục nếu bạn tắt bản nháp (chỉ khi chính việc promote đã lưu trữ nó). Gợi ý mặc định: `lesson` thành skill, `convention` và `decision` thành rule.

- **Mở ở đâu:** [Memory](/memory), tab **To review**, khối **Could be a rule or a skill** (**Promote to rule**, **Promote to skill**, **Not now**) và danh sách **Promoted drafts**.
- **CLI / MCP:** `acc memory promote [--repo <id>]` (liệt kê gợi ý), `acc memory promote <id> --rule|--skill [--id <draft-id>]`, `acc memory promote <id> --dismiss`.
- **Cài đặt:** ngưỡng 3 phiên là hằng số trong code (`PROMOTE_MIN_SESSIONS`).
- **Giới hạn:** mục phải `active` và thuộc ba loại trên. ACC không tự bật bản nháp và không sync gì. Nếu `--id` trùng một file đã có thì ACC thêm hậu tố số. Lệnh ghi vào registry của ACC mà bạn đang dùng, không phải vào repo đang làm việc. Khi in kết quả CLI nói mục "is archived", nhưng code chỉ lưu trữ mục sau khi bản nháp được bật.

## Nhập và xuất

Mô tả: nhập mục từ file hoặc từ rule của repo, xuất toàn bộ ra JSON hoặc Markdown. Nhập luôn xem trước và không ghi gì cho đến khi bạn xác nhận; mục trùng được gộp, không thêm hai lần. Thứ tự nhập khi setup lần đầu: [Lần đầu setup](./first-setup.md).

- **Mở ở đâu:** [Memory](/memory), nút **Import and export**: panel **Import** (chọn file hoặc dán văn bản, **Preview**, rồi **Import**) và panel **Export**.
- **CLI / MCP:** `acc memory import <file> [--format markdown|acc-json|agentmemory] [--scope s] [--type t] [--repo <id>] [--yes]`, `acc memory import --from-repo [<id>] [--yes]` (đọc `AGENTS.md`, rule và steering của repo), `acc memory export [--repo <id>] [--format json|md] [--all] [--output <file>]`.
- **Cài đặt:** không có.
- **Giới hạn:** không có `--yes` thì CLI chỉ in bản xem trước (tối đa 40 dòng đầu) và ghi "Nothing written". File rule mặc định loại `convention`, các nguồn khác mặc định `fact`. JSON giữ phiên bản, nguồn và điểm, nhập lại được y nguyên; Markdown chỉ để đọc. Xuất mặc định lấy `active` và `pending`; `--all` thêm `archived` và `superseded`; mục `forgotten` không bao giờ được xuất. `--output` ghi file với quyền 0600.

## Trí nhớ chia sẻ (home repo)

Mô tả: một [home repo](./workspaces.md) có thể mang trí nhớ cho cả nhóm repo. `memory/global.jsonl` chứa mục không thuộc repo nào và `memory/<id manifest>.jsonl` chứa mục của một repo, mỗi dòng một mục theo dạng bản ghi của `acc memory export --format json`. `acc home add` và mỗi lần `acc home pull` đọc các file này và thêm mọi dòng mới thành mục `active` với nguồn `home`: mục của repo vào workspace cục bộ khớp manifest, mục global vẫn là global. Chỉ `id`, `text` và `type` của dòng được dùng; trạng thái, ghim, độ tin cậy và phạm vi của mục do máy này quyết định, và văn bản được che secret như mọi mục khác. Mỗi dòng chỉ được thêm một lần: văn bản máy này đã có (mục của bạn, hoặc mục đã thêm từ home trước đó) được giữ nguyên, và mục bạn đã quên không bị đưa lại. Mục có dòng bị xoá khỏi file sẽ bị quên (giữ 30 ngày như mọi mục đã quên). `acc home memory propose` đi chiều ngược lại: ghi các mục `active` của bạn vào thư mục checkout để bạn xem lại, commit và mở pull request bằng công cụ của mình.

- **Mở ở đâu:** [Memory](/memory), bộ lọc **Source** = `home`. Trang chi tiết hiện nguồn của mục.
- **CLI / MCP:** `acc home memory propose [<id>] [--workspace <ws>] [--global]`, `acc home memory import [<id>]`. Cả hai được mô tả ở [CLI](./cli.md). `memory_forget` với mục `home` chỉ đánh dấu để xem lại, như mọi mục agent không lưu trong chat này; muốn gỡ cho mọi người, hãy xoá dòng của nó trong home repo.
- **Cài đặt:** `memory.publish` trong `acc.home.yaml`: `off` (mặc định) hoặc `confirmed`. `acc home memory propose` không làm gì khi nó là `off`.
- **Giới hạn:** `propose` chỉ đưa ra mục `active` (không bao giờ mục `pending`), không bao giờ mục đến từ một home, không bao giờ mục repo của workspace không khớp manifest nào, và không bao giờ dòng đã có trong file (cùng id, hoặc cùng loại và văn bản). Dòng giữ dạng bản ghi export với phiên bản, nguồn và thực thể để trống, và các cờ ghim, stale, conflict, đề nghị xoá được xoá; id manifest thay cho tên thư mục cục bộ. Văn bản được che secret lại trước khi ghi. Dòng của repo mà máy này chưa có workspace thì chờ đến khi `acc sync <repo>` đăng ký nó và `acc home memory import` chạy. File lớn hơn 1 MiB, quá 2000 dòng trong một file, một dòng hỏng, hoặc file đặt theo manifest mà home không có đều bị bỏ qua kèm cảnh báo. File hay thư mục là liên kết trỏ ra ngoài home không bao giờ được đọc hay ghi. ACC không bao giờ commit hay push home.

## Phiên chưa gán repo

Mô tả: phiên nhập từ lịch sử chat nhưng chạy trong thư mục không thuộc repo nào đã đăng ký được xếp vào `unassigned` và chưa có trí nhớ. Đăng ký thư mục đó thì các phiên được gán cho repo mới; tầng luật đọc ngay, tầng LLM xếp hàng theo hạn mức.

- **Mở ở đâu:** [Memory → Settings](/memory/settings), khối **Imported sessions in unknown folders** (nút **Register workspace**). Bộ lọc **Show unassigned** ở [Memory](/memory) hiện các mục của vùng này.
- **CLI / MCP:** `acc memory unassigned [--json]`, `acc memory unassigned register <folder>`.
- **Cài đặt:** không có.
- **Giới hạn:** chỉ đăng ký được thư mục còn trên máy này (thư mục lấy gốc git nếu có). Cột **With 3+ turns** cho biết bao nhiêu phiên đủ lượt để rút trích. ACC không ghi gì vào thư mục đó.

## Doctor

Mô tả: báo cáo trạng thái của trí nhớ: số mục theo trạng thái, số repo bật memory và inject, hàng chờ (phiên đến hạn, mục chờ duyệt, cặp cần so sánh, mục đề xuất promote, mục agent đề nghị xoá, phiên chưa gán), số lần gọi LLM hôm nay, đồ thị, vector và các lần chạy gần nhất.

- **Mở ở đâu:** [Memory → Settings](/memory/settings), thẻ **Memory status** (cùng số liệu với CLI).
- **CLI / MCP:** `acc memory doctor [--json]`, `acc memory runs [--limit n] [--json]`.
- **Cài đặt:** không có.
- **Giới hạn:** `acc memory runs` mặc định 20 dòng. Doctor chỉ đọc, không sửa gì.

## Thống kê sử dụng và log nạp

Mô tả: mỗi lần một mục được đưa cho agent ghi một dòng trong log nạp, kèm đường nạp (`hook-start`, `hook-prompt`, `mcp-search`, `resume_context`), hạng, điểm và phiên. Từ log đó ACC tính mục nào được nạp nhiều, nạp cho bao nhiêu phiên, và mục nào chưa từng được nạp (ứng viên để lưu trữ). Được nạp không chứng minh agent đã làm theo.

- **Mở ở đâu:** [Memory](/memory), tab **Recall log** (khối **Used by agents** và bảng log). Trang chi tiết mục có **When it was recalled** và **How agents used it**. Trang chi tiết phiên ở [Sessions](/sessions) có khối **Memory loaded**.
- **CLI / MCP:** không có lệnh riêng; `acc memory show <id>` in "recalled N times".
- **Cài đặt:** không có.
- **Giới hạn:** log nạp giữ 90 ngày (`RECALL_RETENTION_DAYS`); dòng cũ hơn bị dọn khi bảo trì hoặc `acc memory purge`. ACC không tự lưu trữ mục chưa từng được nạp.

## Phiên bản

Mô tả: mỗi lần sửa mục (của bạn, của agent, do gộp hoặc LLM) tạo một phiên bản với văn bản cũ, người sửa và lý do. Khôi phục một phiên bản tạo phiên bản mới có văn bản đó.

- **Mở ở đâu:** `/memory/[id]`, khối **Versions** (nút **Restore this version**), từ liên kết của mục trong [Memory](/memory).
- **CLI / MCP:** `acc memory versions <id>`, `acc memory restore-version <id> <version>`.
- **Cài đặt:** không có.
- **Giới hạn:** nút sửa trên web cho nhập thêm lý do (**Why (optional)**). Xoá vĩnh viễn một mục xoá luôn phiên bản của nó.

## Cặp trùng và mâu thuẫn

Mô tả: khi mục mới gần giống hoặc ngược nghĩa với mục cũ, ACC mở một "cặp". Ca rõ ràng ACC tự xử lý: gần như y hệt thì gộp; phân cực ngược rõ ràng thì mục mới `pending` mang nhãn mâu thuẫn. Ca mơ hồ cần LLM; nếu LLM tắt hoặc hết hạn mức, cặp nằm ở **Needs a look**. ACC không bao giờ tự ghi đè: khi bạn chọn **Replace with new**, mục cũ thành `superseded`.

- **Mở ở đâu:** [Memory](/memory), tab **To review**: các nhóm **Conflicts**, **Needs a look** (nút **Keep both**, **Keep current**, **Merge**) và **May be out of date** (mục nhắc file hoặc thư mục không còn trong repo; nút **Still true**, **Archive**).
- **CLI / MCP:** `acc memory pairs prune [--kind review|replace|contradiction] [--dry-run]` đóng các cặp mà một mục đã không còn sống (đã lưu trữ, bị thay hoặc đã quên).
- **Cài đặt:** không có.
- **Giới hạn:** cặp mà cả hai mục còn sống luôn được giữ mở. `--dry-run` chỉ báo số cặp sẽ đóng. `acc memory status` và doctor đếm số cặp đang chờ.

## Bảo trì, phai nhạt và lưu trữ tự động

Mô tả: mỗi ngày một lần (khoảng 23 giờ một lần, do `tick` gọi) ACC dọn trí nhớ. `fix` và `lesson` phai dần theo `strength = exp(-ngày / 365)` tính từ lần dùng gần nhất; dưới 0.1 thì lưu trữ. `decision`, `convention`, `fact` và mục ghim không phai. Mục `pending` không ai đụng tới trong 14 ngày thì lưu trữ. Mục nhắc file hoặc package đã biến mất bị đánh dấu `stale`. Mục `forgotten` quá hạn bị xoá hẳn. Không có mục `active` nào bị xoá tự động.

- **Mở ở đâu:** không có màn hình riêng; mục `archived` ở [Memory](/memory), tab **Archive**.
- **CLI / MCP:** `acc memory maintain`.
- **Cài đặt:** các ngưỡng (365 ngày, 0.1, 14 ngày) là hằng số trong code.
- **Giới hạn:** `acc memory maintain` in số mục đã phai, đã lưu trữ, đã đánh `stale` và đã xoá. Mục `archived` khôi phục được bằng `acc memory restore <id>`.

## Quên và thùng rác 30 ngày

Mô tả: "quên" chuyển mục sang `forgotten`: ẩn khỏi tìm kiếm, khối nạp và xuất, nhưng khôi phục được trong 30 ngày. Sau đó ACC xoá hẳn. Có thể xoá ngay không hoàn tác, kèm phiên bản và log nạp của mục.

- **Mở ở đâu:** [Memory](/memory): nút **Forget** và **Delete for good** trên từng mục; tab **Archive** có nút **Purge forgotten now**.
- **CLI / MCP:** `acc memory forget <id>`, `acc memory forget <id> --now`, `acc memory restore <id>`, `acc memory purge`. Agent dùng `memory_forget`.
- **Cài đặt:** không có. Thời hạn 30 ngày là `FORGET_RETENTION_DAYS`.
- **Giới hạn:** `acc memory purge` xoá mục `forgotten` đã quá hạn và dòng log nạp cũ. Trên web có hộp xác nhận trước khi quên hoặc xoá. Trạng thái `forgotten` thấy được ở tab **Archive** bằng bộ lọc trạng thái.

## Corrections

Mô tả: correction là bản ghi rằng người dùng đã nói với agent "cái đó sai, cái này mới đúng". Nó không phải memory: nó nằm trong bảng riêng `rule_corrections` với hai câu, rule liên quan (khi có rule khớp), các file và phiên. Có ba đường thêm một correction. MCP prompt `correct` (ví dụ `/mcp__agent-control-center__correct` trong Claude Code) bảo agent nói lại lỗi rồi gọi `record_correction` (method `prompt`). Agent có thể tự gọi `record_correction` (method `tool`). Khi repo giữ nội dung phiên, tầng luật của rút trích còn đọc các prompt bắt đầu bằng `/correct`, `correction:`, `sửa lại:` hoặc `sai rồi` (method `detected`). Viết `sai -> đúng` (cũng nhận `=>` hoặc `→`) sau dấu hiệu để điền cả hai vế; không có mũi tên thì toàn bộ văn bản là vế `right`. Dấu hiệu nằm trong khối code bị bỏ qua. Prompt phát hiện được không lưu lại lần nữa nếu agent đã ghi correction trong cùng phiên trong 10 phút sau đó. Correction phát hiện được chưa có rule, và theo cùng điều kiện với rút trích: phiên dưới 3 lượt hoặc repo tắt memory thì bị bỏ qua.

- **Mở ở đâu:** tab **Audit** của [Library › Rules](/library/rules?tab=audit) liệt kê chúng dưới các kết quả (mới nhất trước, kèm số lần theo rule và liên kết tới phiên), phần **Audit** trên trang một rule cũng vậy. Trong terminal dùng `acc rules corrections`.
- **CLI / MCP:** `acc rules corrections [--workspace <id>] [--rule <id>] [--since 30d] [--limit n] [--json]`; MCP `record_correction`.
- **Cài đặt:** `acc content on` để phát hiện từ prompt. Correction được giữ theo thời hạn telemetry (mặc định 180 ngày), bị xoá bởi `acc sessions prune --all`, đi theo repo khi `acc workspace merge`; `acc workspace delete` đưa chúng vào thùng rác cùng workspace.
- **Giới hạn:** mỗi vế tối đa 300 ký tự, được làm sạch như memory (bỏ `<private>`, che secret), tối đa 10 path. Correction không tự biến thành memory. `acc rules audit` tách mỗi rule thành các câu và đếm correction của 30 ngày qua theo từng câu (theo tỉ lệ từ khóa của correction có trong câu), nên rule bị sửa nhiều nhất được xếp lên đầu.

## Công cụ MCP của trí nhớ

Mô tả: agent đọc và ghi trí nhớ qua ba công cụ MCP của ACC. Chúng trả kết quả rỗng kèm lý do thay vì báo lỗi khi ACC tắt cho repo, thiếu database hoặc memory tắt.

| Công cụ | Tham số | Hành vi |
| --- | --- | --- |
| `memory_search` | `query`, `repo`, `type`, `limit`, `includePending` | Trả mục của repo đang làm cộng mục `global`, kèm id, loại, trạng thái, `confidence`, điểm, nguồn và nhãn `chưa xác nhận`. Mặc định 5 kết quả, tối đa 20. Mỗi kết quả được ghi vào log nạp với đường `mcp-search`. |
| `memory_save` | `text`, `type`, `scope`, `entities` (tối đa 10) | Lưu mục `active` với nguồn `agent`. Mục mâu thuẫn thì chờ người xác nhận; nội dung đã có thì được gộp. |
| `memory_forget` | `id` (id đầy đủ, 12 ký tự đầu hoặc dạng `mem:<id>`) | Mục do chính kết nối đó lưu thì bị quên ngay. Mục khác chỉ được đánh dấu "đề nghị xoá" để người duyệt. |

`resume_context` cũng trả hồ sơ project và các mục hàng đầu khi memory bật cho repo.

- **Mở ở đâu:** không có (agent gọi qua MCP). Mục agent đề nghị xoá hiện ở tab **To review** của [Memory](/memory) dưới dạng nhãn **Agent asks to delete**.
- **CLI / MCP:** `memory_search`, `memory_save`, `memory_forget`, `resume_context`.
- **Cài đặt:** `acc memory on|off [--repo <id> | --all]` bật hoặc tắt memory cho repo (mặc định bật). Quy tắc `session-handoff` đã nhắc agent gọi các công cụ này.
- **Giới hạn:** văn bản tối đa 300 ký tự và không chứa secret. Nguồn phiên của mục lưu bằng phiên đang chạy gần nhất của tool đó trong repo, vì server MCP không biết nó phục vụ phiên nào.

## Trang Memory

Mô tả: nơi quản lý trí nhớ của mọi repo. Có năm tab: **All**, **To review**, **Archive**, **Graph**, **Recall log**. Danh sách phân trang 50 dòng.

- **Mở ở đâu:** [Memory](/memory) trên menu chính.
- **CLI / MCP:** xem các mục khác trong trang này (`acc memory ...`).
- **Cài đặt:** bộ lọc lưu trong URL: tìm kiếm văn bản, repo, phạm vi, loại, trạng thái, nguồn (`user`, `agent`, `auto-rule`, `llm`, `import`), tool, **Since**, **Pinned only**, **Show unassigned**. Cột bảng: loại, nội dung, nơi, `confidence`, số lần gặp, số lần được nạp, cập nhật.
- **Giới hạn:** tab **To review** gộp mục chờ duyệt, cặp cần xem, mục stale và gợi ý promote; nhãn số trên tab là tổng của chúng. Mục `unassigned` bị ẩn trừ khi bật **Show unassigned**. Chế độ che tên ở [Display](/settings/display) che nội dung mục.

## Trang chi tiết một mục

Mô tả: trang `/memory/[id]` hiện đầy đủ một mục: nội dung và trạng thái, điểm (`confidence`, `strength`, số lần gặp), người tạo, thời điểm tạo và dùng gần nhất, nguồn (liên kết tới phiên và lượt; phiên quá 30 ngày hiện "session no longer kept" nhưng mục vẫn còn), phiên bản, thực thể, mục liên quan, lịch sử nạp và việc đã promote.

- **Mở ở đâu:** bấm một mục ở [Memory](/memory); URL dạng `/memory/<id>`.
- **CLI / MCP:** `acc memory show <id> [--json]`.
- **Cài đặt:** không có.
- **Giới hạn:** từ trang này có thể sửa (**Edit**, **Save as a new version**), đổi phạm vi, gộp mục khác vào (**Merge another memory into this one**), khôi phục phiên bản, ghim, quên. Mục bị thay hiện **Replaced by**; mục đã quên hiện ngày bị xoá hẳn (**Purged for good on**).

## Tab Memory của repo

Mô tả: đúng những gì agent thấy khi làm ở repo đó: mục của repo cộng mục `global`, hồ sơ project, mục được nạp gần đây và đồ thị của repo.

- **Mở ở đâu:** [Workspaces](/workspaces) → chọn repo → tab **Memory**.
- **CLI / MCP:** `acc memory list --repo <id>`, `acc memory on|off [--repo <id>]`, `acc memory inject on|off [--repo <id>]`.
- **Cài đặt:** công tắc **Memory for this repo** (tắt thì dừng rút trích và nạp cho repo; mục `global` từ repo khác cũng không được nạp ở đây) và **Inject at session start** (đưa hồ sơ và các mục hàng đầu vào phiên mới).
- **Giới hạn:** danh sách rút gọn, có dòng "Showing {n} of {total}" và nút **Open in Memory** để xem hết. Viết tay hồ sơ giới hạn 500 byte.

## Công tắc theo repo và theo toàn cục

Mô tả: mọi công tắc trí nhớ đều có hai tầng: giá trị riêng của repo, rồi giá trị toàn cục (`--all`), rồi mặc định có sẵn. Dòng nào repo không đặt thì lấy toàn cục.

- **Mở ở đâu:** [Memory → Settings](/memory/settings), bảng **Per repo** (công tắc **Memory**, CLI đọc phiên, hạn mức, tự duyệt, hạn mức duyệt). Xem thêm [Settings](./settings.md).
- **CLI / MCP:** `acc memory on|off [--repo <id> | --all]`, `acc memory inject on|off [--repo <id> | --all]`, `acc memory confirmed-only on|off [--repo <id> | --all]`, `acc memory llm kiro|cursor|off [--repo <id> | --all]`, `acc memory auto-review off|tag|apply|inherit [--repo <id> | --all] [--limit n]`.
- **Cài đặt:** mặc định: memory bật, inject theo `defaults.inject` (mặc định `off`), `confirmed-only` bật, `llm` theo tool của phiên, `auto-review` `off`, hạn mức 20 và 20.
- **Giới hạn:** các lệnh trên cần `--repo <id>`, `--all` hoặc chạy trong repo đã đăng ký; không thì lệnh báo lỗi. Sau khi đổi, khối nạp đầu phiên được ghi lại. `acc memory llm auto` đưa CLI đọc phiên về mặc định (theo tool của phiên); giá trị này không có trong dòng usage.

## Chưa có

- Quét lại đồ thị tự động khi lockfile hoặc `package.json` đổi, hoặc mỗi ngày: code chỉ quét khi gọi `acc memory graph scan` hoặc nút **Scan repos**.
- LLM viết lại hồ sơ project khi có từ 5 mục mới hoặc mỗi tuần: hồ sơ chỉ tự sinh từ code hoặc viết tay.
- Mục "Memory sinh ra từ phiên này" trên trang chi tiết phiên: trang chỉ có khối **Memory loaded**. Nguồn của mục vẫn dẫn về phiên ở `/memory/[id]`.
- Model embedding nhẹ tuỳ chọn `all-MiniLM-L6-v2`: code chỉ dùng `multilingual-e5-small`.
- Lệnh CLI đặt hạn mức LLM rút trích theo ngày (`daily_llm_limit`): chỉ chỉnh được ở Settings → Memory.
