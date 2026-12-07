---
title: Bàn giao phiên
order: 7
icon: history
summary: ACC giữ một bản tóm tắt ngắn cho từng repo và nhánh để phiên mới, ở tài khoản hay công cụ khác, làm tiếp được việc đang dở.
---

# Bàn giao phiên

Khi bạn đổi tài khoản hoặc đổi công cụ giữa chừng, agent mới không biết bạn đang làm gì. ACC đã ghi mọi phiên trên máy, nên nó giữ một bản bàn giao (handoff) cho từng mạch việc và đưa lại cho phiên mới. Bản bàn giao chỉ nằm trên máy này, secret được che trước khi ghi. Chi tiết thiết kế: `docs/spec-handoff.md` trong repo ACC.

## Mạch việc và bản bàn giao

Mô tả: Một mạch việc (thread) là một cặp repo và nhánh git. Mọi phiên trong cùng repo và nhánh thuộc cùng một mạch. Với nhánh `main`, `master` và `develop`, ACC thêm feature Spec Kit đang làm của phiên gần nhất để tách mạch (repo, nhánh và spec). Mỗi mạch có một bản bàn giao với trạng thái `Running`, `Turn done`, `Cut off mid-turn` hoặc `Ended`. Phiên bị coi là bị ngắt khi kết thúc bằng lỗi lượt, hoặc khi đã bắt đầu một lượt rồi im quá 10 phút.

- **Mở ở đâu:** Thẻ **Handoff** ở đầu trang repo ([Workspaces](/workspaces)) và ở trang chi tiết phiên. Danh sách mạch ở [Threads](/threads).
- **CLI / MCP:** `acc handoff list [--workspace <id>] [--json]`, `acc handoff show [--workspace <id>] [--branch <name>]`.
- **Cài đặt:** Không có.
- **Giới hạn:** Mạch không có event trong 30 ngày thì bị xoá (`HANDOFF_RETENTION_DAYS`). Bản bàn giao không lưu email hay tên tài khoản. `--branch` bắt buộc khi ACC không đọc được nhánh hiện tại.

## Phần tự động

Mô tả: ACC tự tính phần tự động, không dùng LLM, sau mỗi lần ingest có kết thúc lượt, lỗi lượt, kết thúc phiên hoặc phát hiện phiên bị ngắt. Nội dung: mục tiêu mặc định là prompt đầu của mạch, số phiên và số lượt, file đã đổi (đường dẫn và `+/-`, lấy từ event sửa file và từ git), lệnh lỗi gần đây, spec và task chưa xong, thông tin git (nhánh, commit cuối, so với nhánh gốc, file chưa commit) và prompt cuối khi lượt bị ngắt. Phần này luôn có, kể cả khi agent không kịp viết gì (ví dụ hết credit giữa lượt).

- **Mở ở đâu:** Thẻ **Handoff** ([Workspaces](/workspaces) → repo) và [Threads](/threads).
- **CLI / MCP:** `acc handoff write [--workspace <id>] [--branch <name>]` tính lại ngay.
- **Cài đặt:** Công tắc **Keep handoffs** (xem mục Bật và tắt bàn giao).
- **Giới hạn:** Không chạy trên hot path của hook: chạy trong ingest. Lệnh git chờ tối đa 2 giây. Tối đa 30 file, prompt cuối cắt 500 ký tự. Repo tắt content chỉ còn phần tự động từ metadata, không có prompt.

## Phần tường thuật (save_handoff)

Mô tả: Agent tự viết bốn mục `goal`, `done`, `decisions`, `next` và tuỳ chọn `notes` bằng MCP tool `save_handoff`. Quy tắc `session-handoff` mà ACC đồng bộ ra mọi công cụ (đang bật) bảo agent gọi tool này khi kết thúc một việc hoặc khi bạn nói "bàn giao" hoặc "handoff". Phần tường thuật được hiện cùng phần tự động: mục `goal` thay cho mục tiêu mặc định (prompt đầu), `next` thay cho việc tiếp theo suy ra. Nếu sau đó có event mới, mục đó được đánh dấu cũ hơn phần tự động.

- **Mở ở đâu:** Kết quả hiện ở thẻ **Handoff** (`Goal`, `Next step`).
- **CLI / MCP:** MCP `save_handoff({ goal, done, decisions, next, notes })`. Repo và nhánh do server tự xác định từ thư mục đang chạy.
- **Cài đặt:** Quy tắc `session-handoff` trong [Rules](/library/rules).
- **Giới hạn:** Mỗi mục tối đa 2000 ký tự, đã che secret. Trả `saved: false` khi ACC tắt cho repo, thư mục không phải workspace đã đăng ký hoặc bàn giao đang tắt.

## Nạp bản bàn giao vào phiên mới (resume_context)

Mô tả: MCP tool `resume_context` trả bản bàn giao của repo và nhánh hiện tại cùng những gì xảy ra từ lúc agent ghi lần cuối, hồ sơ dự án (`profile`) và các memory phù hợp (khi memory bật cho repo). Quy tắc `session-handoff` bảo agent gọi nó trước khi trả lời tin nhắn đầu tiên. Trước khi trả, tool nạp nhanh spool còn chờ để bản đọc được mới nhất.

- **Mở ở đâu:** Không có (agent gọi).
- **CLI / MCP:** MCP `resume_context({ branch?, spec? })`. Trả `found: false` kèm lý do khi không có bản nào.
- **Cài đặt:** Không có.
- **Giới hạn:** Dùng được ở mọi công cụ có MCP của ACC, kể cả Claude Code và Codex (các công cụ này không có hook đưa vào phiên). Cần thư mục là workspace đã đăng ký.

## Tự đưa vào phiên (inject)

Mô tả: Khi `inject` bật cho repo, hook đưa bản bàn giao, hồ sơ dự án và memory vào phiên mới mà agent không cần gọi gì. Kiro in ra stdout ở `agentSpawn` (kiro-cli) và `SessionStart` (Kiro IDE). Cursor trả `additional_context`: ở `sessionStart` (CLI) và ở lượt đầu của mỗi conversation qua `beforeSubmitPrompt` (IDE, chỉ một lần mỗi conversation). Hook chỉ đọc file `~/.acc/handoff/<repo>/<nhánh>.inject.txt` mà ACC đã tính sẵn, không mở database và không chạy git.

- **Mở ở đâu:** Công tắc **Print the handoff into new sessions** (toàn cục) và **Inject** (từng repo) ở [Privacy](/settings/privacy).
- **CLI / MCP:** `acc handoff inject on|off [--workspace <id> | --all]`, `acc handoff status`.
- **Cài đặt:** `defaults.inject: on|off` trong `acc.config.yaml` (mặc định `off`) áp dụng cho repo chưa có cài đặt riêng. Cài đặt riêng của repo thắng, rồi tới công tắc toàn cục, rồi tới `defaults.inject`.
- **Giới hạn:** Tổng khối in ra tối đa 4096 byte: bản bàn giao 2048, hồ sơ 512, memory 1536 (tối đa 8 memory). Khi quá dài thì cắt memory trước, rồi hồ sơ, rồi bản bàn giao. Bản bàn giao cũ hơn 7 ngày không được in. Claude Code và Codex không có đường inject này. Ghi chú trong giao diện nói inject bật sẵn cho bốn repo chính, nhưng mặc định trong code là `defaults.inject` (`off`).

## Copy prompt làm tiếp

Mô tả: Nút **Copy resume prompt** trên thẻ **Handoff** và trong từng dòng của Threads đưa vào clipboard một prompt dán vào bất kỳ công cụ nào: "Đây là bản bàn giao của việc đang dở trong repo ..., nhánh ... Đọc nó, xác nhận lại mục tiêu và bước tiếp theo trong 3 dòng, rồi làm tiếp." kèm toàn bộ bản bàn giao.

- **Mở ở đâu:** Thẻ **Handoff** ở trang repo và trang chi tiết phiên, cột cuối của [Threads](/threads).
- **CLI / MCP:** `acc handoff copy [--workspace <id>] [--branch <name>]` (không có clipboard thì in prompt ra màn hình).
- **Cài đặt:** Không có.
- **Giới hạn:** Chế độ **Redact names** chỉ ẩn trên màn hình, bản copy vẫn mang nội dung thật.

## Tóm tắt bằng LLM (summarize)

Mô tả: `acc handoff write --summarize` nhờ một tool (mặc định Kiro, hoặc Cursor) viết phần tường thuật gồm mục tiêu, đã làm, quyết định và bước tiếp theo, từ một đoạn trích đã che secret của phiên cuối. Tốn một credit của tool đó và tính vào `daily_llm_limit`; không tự chạy. Nếu không chạy được, bản bàn giao giữ phần tóm tắt tự động. `acc handoff summarizer` chọn tool cho từng repo hoặc cho tất cả.

- **Mở ở đâu:** [Settings → Privacy](/settings/privacy), ô chọn **Tool that writes the summary** (`kiro`, `cursor`, `off`).
- **CLI / MCP:** `acc handoff write --summarize [--tool kiro|cursor]`, `acc handoff summarizer kiro|cursor|off|inherit [--workspace <id> | --all]`.
- **Cài đặt:** tool lưu theo repo trong `acc.db`; `inherit` quay về mặc định (`kiro`). `acc handoff status` in thêm cột `summarize`.
- **Giới hạn:** `off` tắt hẳn `--summarize`. Khi bị bỏ qua, lệnh in `summarize skipped (<trạng thái>): kept the automatic summary`.

## Bật và tắt bàn giao

Mô tả: Công tắc **Keep handoffs** bật hoặc tắt bàn giao toàn cục hay từng repo. Tắt thì ACC ngừng tạo bản mới, xoá bản đã lưu và không đưa vào phiên: thẻ hiện `Handoff is off for this repo` kèm link tới Privacy. `acc handoff clear` xoá bản của một mạch mà không tắt tính năng.

- **Mở ở đâu:** [Privacy](/settings/privacy), mục **Session handoff** (công tắc toàn cục và danh sách **Per repo**).
- **CLI / MCP:** `acc handoff on|off [--workspace <id> | --all]`, `acc handoff clear [--workspace <id>] [--branch <name>]`, `acc handoff status`.
- **Cài đặt:** Mặc định bật. Cài đặt riêng của repo thắng công tắc toàn cục.
- **Giới hạn:** `acc handoff status` liệt kê công tắc `handoff` và `inject` của từng workspace và tình trạng ingest agent.

## Cập nhật tự động (tick và ingest agent)

Mô tả: Mọi bước tạo và cập nhật bản bàn giao chạy tự động, bạn không cần gõ lệnh. Hook khởi động `acc handoff tick` sau một lượt, lúc phiên bắt đầu hoặc kết thúc: tick nạp spool rồi tính lại mọi mạch. Trên macOS, ingest agent (LaunchAgent `com.acc.ingest`) chạy tick mỗi 60 giây để một lượt bị ngắt cũng được nhận ra dù không còn hook nào chạy. `acc sync` và `acc hooks install` tự cài agent này. Chi tiết xem [Hook và ingest](./hooks.md).

- **Mở ở đâu:** Không có.
- **CLI / MCP:** `acc handoff agent on|off|status`, `acc handoff tick`.
- **Cài đặt:** `acc handoff agent off` ghi file `~/.acc/ingest-agent.off` để ACC không cài lại.
- **Giới hạn:** Chỉ macOS. Hệ khác báo `ingest agent is only available on macOS`: bản bàn giao vẫn cập nhật qua hook sau mỗi lượt. Chỉ một tick chạy tại một thời điểm.

## Mạch việc theo nhánh

Mô tả: Trang **Threads** gom mạch theo repo và nhánh, chia **Open threads** (đang chạy, bị ngắt, xong lượt) và **Ended threads**. Mỗi dòng có repo, nhánh (kèm spec), trạng thái, mục tiêu, việc tiếp theo, thời điểm cập nhật cùng công cụ cuối, nút **Last session** và nút copy prompt làm tiếp. Khi nhiều công cụ cùng làm một mạch, bản bàn giao ghi công cụ nào sửa file nào và file nào đang sửa dở bởi phiên nào. Bản bàn giao còn lưu ở `~/.acc/handoff/<workspace>/<nhánh>.md` (quyền 0600).

- **Mở ở đâu:** [Threads](/threads), nút **Threads** ở [Sessions](/sessions).
- **CLI / MCP:** `acc handoff list [--workspace <id>] [--json]`, `acc handoff show --branch <name>`.
- **Cài đặt:** Không có.
- **Giới hạn:** Mạch chỉ xuất hiện sau lượt đầu của agent trong repo đã đăng ký. Không có thao tác nào trên trang này ngoài mở phiên và copy prompt.

## Chưa có

- Đồng bộ bản bàn giao giữa các máy hoặc cho người khác trong team: spec-handoff.md (mục 1.2) để dành cho Phase 2, Team Center.
- Học rule hoặc skill tự động từ dữ liệu phiên: spec-handoff.md (mục 13) chỉ là hướng đi, chưa có spec riêng.
