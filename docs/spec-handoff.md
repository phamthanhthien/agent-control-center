# ACC — Spec: Bàn giao phiên (Session handoff)

> Trạng thái: Draft v0.1 · 27/11/2026 · Owner: Thiên · Người viết: AC Center
> Liên quan: `docs/spec-phase1.md` (§8.5 nội dung phiên, §9 ingest, §10 hook), MCP server `@acc/mcp`.

## 0. Tóm tắt

Anh Thiên dùng một tài khoản Kiro/Cursor tới khi hết credit rồi đăng nhập tài khoản khác. Lịch sử chat nằm trong tài khoản/tool cũ, nên agent mới "mất trí": không biết đang làm gì, đã quyết gì, còn dở gì.

ACC đã ghi mọi phiên trên máy, không phụ thuộc tài khoản hay tool. Spec này thêm **bản bàn giao (handoff)**: sau mỗi lượt/phiên ACC giữ một bản tóm tắt ngắn theo từng *mạch việc* (repo + nhánh), và phiên mới — dù tài khoản khác, tool khác (Kiro ↔ Cursor), hay chat mới — nhận lại bản đó ngay từ đầu.

Nguyên tắc: **trí nhớ nằm ở repo và ở ACC trên máy, không nằm trong tài khoản.**

## 1. Mục tiêu và không làm

### 1.1 Mục tiêu
- H-G1. Đổi tài khoản hoặc đổi tool giữa chừng: phiên mới biết mục tiêu, trạng thái, quyết định và bước tiếp theo mà anh không phải kể lại.
- H-G2. Hết credit giữa lượt (không kịp tóm tắt) vẫn có bản bàn giao dùng được.
- H-G3. Dùng chung cho Kiro (IDE + CLI) và Cursor (IDE + CLI); Claude Code/Codex dùng được qua MCP khi bật.
- H-G4. Chỉ trên máy, che secret, tắt được theo repo.

### 1.2 Không làm (đợt này)
- Đồng bộ bàn giao giữa các máy hoặc cho người khác trong team (Phase 2, Team Center).
- Tự đổi tài khoản, quản lý credit hay đọc thông tin tài khoản.
- Fine-tune model. Học thành rule/skill tự động (để spec riêng, xem §11).

## 2. Khái niệm

- **Mạch việc (thread):** khoá `workspace + git branch`. Mọi phiên trong cùng repo và nhánh thuộc cùng mạch. Nhánh `main`/`develop` dùng thêm spec Spec Kit đang active (nếu có) để tách mạch: `workspace + branch + spec`.
- **Bản bàn giao (handoff):** một tài liệu ngắn (mục tiêu ≤ 1.500 token khi đưa vào ngữ cảnh) cho một mạch, gồm phần **tự động** (ACC tính từ dữ liệu, không cần LLM) và phần **tường thuật** (agent tự viết).
- **Phiên bị ngắt:** phiên kết thúc bằng `turn.error`, hoặc dừng giữa lượt (có `turn.start` không có `turn.stop`) quá 10 phút. Thường do hết credit hoặc đóng app.

## 3. User stories

- US-H1. Kiro tài khoản A đang làm `feature/update` ở `admin-portal`, hết credit. Anh đăng nhập tài khoản B, mở chat mới, gõ "làm tiếp". Câu trả lời đầu tiên của agent nói đúng mục tiêu, việc vừa làm và bước tiếp theo.
- US-H2. Anh chuyển từ Kiro sang Cursor CLI cùng repo/nhánh. Cursor nhận cùng bản bàn giao.
- US-H3. Anh mở dashboard, vào một phiên hoặc repo, thấy thẻ *Bàn giao* và bấm *Copy prompt làm tiếp* để dán vào bất kỳ tool nào.
- US-H4. Anh tắt bàn giao cho một repo nhạy cảm: không tạo, không đưa vào ngữ cảnh.

## 4. Nội dung bản bàn giao

```md
# Bàn giao · admin-portal · feature/update · cập nhật 27/11 14:05 (Kiro CLI)
Trạng thái: bị ngắt giữa lượt (turn.error) | xong lượt | đang chạy
## Mục tiêu            ← tường thuật (agent) / fallback: prompt đầu của mạch
## Đã làm               ← tường thuật + tự động
## Quyết định           ← tường thuật
## Việc tiếp theo       ← tường thuật / fallback: prompt cuối chưa xong
## File đã đổi          ← tự động: path, +/-, op (từ file.edit + git diff --stat so với base)
## Lệnh lỗi gần đây     ← tự động: program+sub, exit code (từ shell.exec ok=false)
## Spec / tasks         ← tự động: spec active, task chưa tick trong tasks.md (từ workflow_status)
## Git                  ← tự động: nhánh, commit cuối, file chưa commit
## Prompt cuối          ← tự động: prompt cuối của anh (cắt 500 ký tự, đã che secret) nếu lượt bị ngắt
```

Phần tự động luôn có, kể cả khi agent không kịp viết gì (H-G2). Phần tường thuật được giữ từ lần lưu gần nhất và đánh dấu "cũ hơn phần tự động" nếu sau đó còn sự kiện mới.

## 5. Tạo bản bàn giao

### 5.1 Phần tự động (ACC, không dùng LLM)
- Tính lại sau mỗi lần ingest có `turn.stop`, `turn.error`, `session.end` hoặc khi phát hiện phiên bị ngắt.
- Nguồn: `agent_events`, `agent_content` (prompt cuối), `git` (chạy `git status --porcelain`, `git log -1`, `git diff --stat <merge-base>` trong repo, timeout 2 s), Spec Kit index.
- Không chạy trên hot path của hook. Chạy trong ingest/daemon.

### 5.2 Phần tường thuật (agent tự viết)
- MCP tool mới `save_handoff({ goal, done, decisions, next, notes? })` (ghi đè các mục tương ứng của mạch hiện tại; workspace/branch do server tự xác định từ `--workspace` nếu có, không thì từ MCP roots/cwd và git; xem spec-phase1 "Cài đặt cấp người dùng").
- Steering/rule ACC sync ra mọi tool (always-on, ngắn; gọi tool MCP `agent-control-center`): *"Trước khi kết thúc một việc, hoặc khi người dùng nói 'bàn giao'/'handoff', gọi `save_handoff`. Đầu mỗi phiên, gọi `resume_context` trước khi làm."*
- Tuỳ chọn `acc handoff write --summarize`: ACC chạy chính `kiro-cli`/`cursor-agent` ở chế độ headless trên máy để viết phần tường thuật từ nội dung phiên (dùng credit của tool, không gửi dữ liệu đi đâu ngoài tool anh đang dùng). Mặc định tắt.

## 6. Đưa bản bàn giao vào phiên mới

Ba đường, dùng song song; đường nào có trước dùng trước:

1. **MCP `resume_context({ branch?, spec? })`** → trả bản bàn giao của mạch hiện tại + các sự kiện quan trọng kể từ lúc bản được lưu. Dùng được ở mọi tool có ACC MCP.
2. **Hook khởi động phiên (tự động, opt-in theo repo):**
   - Kiro CLI: hook `agentSpawn` — stdout được đưa vào ngữ cảnh agent. In bản bàn giao rút gọn (≤ 2 KB), exit 0. **Thay đổi so với quyết định cũ "hook im lặng"**: chỉ in khi `handoff.inject = on` cho repo đó và có bản bàn giao < 7 ngày.
   - Kiro IDE: hook `SessionStart` (command) — mô tả hook trong chính Kiro IDE 1.4.x ghi "exit 0 — stdout forwarded for SessionStart/UserPromptSubmit/PreToolUse". Xác nhận từ mã nguồn, chưa chạy IDE thật. Dùng cùng lệnh in bản bàn giao rút gọn.
   - Cursor CLI: hook `sessionStart` trả JSON `{"additional_context": "..."}` — `cursor-agent` đưa chuỗi đó vào ngữ cảnh (đã thử thật). Hook này **không** ghi `inject-seen`.
   - Cursor IDE (Agents Window / composer): `sessionStart` chạy khi tạo composer (thường *trước* `beforeSubmitPrompt`) nhưng là fire-and-forget: ghi `hooksAdditionalContext` lên composer handle có thể mất race với `appendComposer`. Đường chắc chắn tới model ở lượt 1 là `beforeSubmitPrompt` → `{"continue":true,"additional_context":"..."}` (workbench gắn vào `beforeSubmitPromptHookAdditionalContexts` / `UserMessage.hookAdditionalContexts`). ACC chỉ ghi `~/.acc/inject-seen/<conversation_id>` khi `beforeSubmitPrompt` thực sự inject, để `sessionStart` không nuốt quyền inject của IDE. `user_message` chỉ dùng khi `continue:false` (chặn prompt), không phải đường rewrite. Rule always-on `session-handoff` (`resume_context`) là đường dự phòng nếu inject tắt hoặc IDE đổi hành vi.

**Kết quả H0 (27/11/2026, máy này, kiro-cli 2.27.1, cursor-agent 2026.11.22, Kiro IDE 1.4.x, Cursor IDE):**

| Đường | Kết quả | Cách kiểm |
|---|---|---|
| kiro-cli `agentSpawn`, chế độ tương tác | stdout **vào ngữ cảnh**: agent trích đúng dòng sentinel | pty, agent tạm có hook `echo SENTINEL` |
| kiro-cli `agentSpawn`, `--no-interactive` | hook **không chạy** (chỉ `userPromptSubmit` chạy) | cùng agent, `--no-interactive` |
| kiro-cli `userPromptSubmit` | stdout vào ngữ cảnh ở mọi chế độ (nhưng chạy mỗi lượt) | `--no-interactive` |
| Cursor CLI `sessionStart` | `additional_context` **vào ngữ cảnh** | repo tạm có `.cursor/hooks.json` |
| Kiro IDE `SessionStart` | stdout được chuyển tiếp theo mô tả hook của IDE | đọc `extension.js` của kiro-agent; chưa chạy IDE |
| Cursor IDE `sessionStart` | schema có `additional_context`, nhưng workbench chạy hook không `await` khi tạo composer → hay mất race; **không** được dùng để claim `inject-seen` | đọc `workbench.desktop.main.js`; phiên IDE 27/11 `ef55e6bf` |
| Cursor IDE `beforeSubmitPrompt` | `additional_context` **vào ngữ cảnh lượt đầu** (một lần/conversation, sau khi claim) | workbench gắn `U2` → `hookAdditionalContexts`; ACC từ 27/11 (round 2) |

Hệ quả: tự đưa vào phiên chạy được ở kiro-cli tương tác, Cursor CLI (`sessionStart`), Cursor IDE (`beforeSubmitPrompt` lần đầu, không bị `sessionStart` chặn claim), và Kiro IDE (theo mô tả). Với `kiro-cli --no-interactive` chỉ còn đường MCP `resume_context`.
3. **Thủ công:** `acc handoff copy` (đưa *prompt làm tiếp* vào clipboard) và nút *Copy prompt làm tiếp* trên dashboard. Prompt dạng: "Đây là bản bàn giao của việc đang dở… Đọc, xác nhận lại mục tiêu và bước tiếp theo trong 3 dòng, rồi làm tiếp."

(Không ghi file vào repo — Q3.)

## 7. Dữ liệu

- Bảng `handoffs`: `id, workspace, branch, spec, status (running|turn_done|interrupted|ended), auto_json, narrative_json, narrative_at, updated_at, last_session_id, last_tool, last_surface`.
- Bảng `handoff_sessions`: `handoff_id, session_id` (phiên nào thuộc mạch nào).
- File: `~/.acc/handoff/<workspace>/<branch>.md` (0600).
- Giữ 30 ngày như nội dung phiên; mạch không có sự kiện 30 ngày thì xoá.
- Không lưu email, tên tài khoản hay id tài khoản (giữ quyết định riêng tư cũ). ACC không cần biết tài khoản nào: mạch được nhận diện bằng repo + nhánh.

## 8. CLI, MCP, dashboard

| Lệnh | Mô tả |
|---|---|
| `acc handoff show [--workspace] [--branch]` | In bản bàn giao |
| `acc handoff copy` | Copy prompt làm tiếp |
| `acc handoff list` | Các mạch và trạng thái |
| `acc handoff write [--summarize] [--tool kiro\|cursor]` | Tính lại ngay; `--summarize` để Kiro (mặc định) hoặc Cursor viết phần tường thuật |
| `acc handoff summarizer kiro\|cursor\|off\|inherit [--workspace \| --all]` | Chọn tool cho `--summarize` (cũng ở Settings › Privacy) |
| `acc handoff on\|off [--workspace]` · `inject on\|off` | Bật/tắt bàn giao và việc tự đưa vào phiên |
| `acc handoff clear [--branch]` | Xoá bản bàn giao của mạch |

MCP: `resume_context`, `save_handoff`. Dashboard: thẻ *Bàn giao* ở trang chi tiết phiên và trang repo (trạng thái, cập nhật lúc nào, bởi tool nào, nút Copy), trang *Mạch việc* liệt kê mạch đang dở; Settings › Privacy có hai công tắc.

## 9. Riêng tư
- Chỉ trên máy. Che secret như §8.5 trước khi ghi. Redact mode trên dashboard ẩn mục tiêu, prompt và tên file.
- Bàn giao bật theo nội dung phiên: repo tắt nội dung thì chỉ còn phần tự động từ metadata (file, lệnh, git), không có prompt.

## 10. Kế hoạch

- **H0 — Kiểm chứng (½ ngày):** Kiro CLI `agentSpawn` stdout vào ngữ cảnh? Kiro IDE? Cursor `sessionStart` có trả ngữ cảnh được không? Ghi kết quả vào §6.
- **H1 — Phần tự động + CLI + `resume_context`:** bảng, tính lại sau ingest, phát hiện phiên bị ngắt, file mirror, `acc handoff show|copy|list|clear`.
- **H2 — `save_handoff` + steering:** tool MCP, rule ngắn sync ra Kiro/Cursor, kiểm tra agent thực sự gọi ở đầu và cuối việc.
- **H3 — Tự đưa vào phiên:** hook Kiro CLI (và IDE/Cursor nếu H0 cho phép), opt-in.
- **H4 — Dashboard:** thẻ Bàn giao, trang Mạch việc, công tắc Privacy.
- **H5 (tuỳ chọn) — `--summarize`. Đã làm (06/12/2026).** Chủ dự án chọn Kiro làm mặc định, nhưng tool chọn được: cài đặt `summarize_tool` (`kiro`, `cursor`, `off`; toàn cục hoặc theo repo; Settings › Privacy hoặc `acc handoff summarizer`) và `--tool` ghi đè từng lần. Dùng lại `buildExcerpt`, `runProvider`, `providerAvailable` của memory: gửi đoạn trích đã che secret của phiên cuối trong mạch, nhận JSON `{goal, done, decisions, next}`, lưu bằng `saveNarrative` (che secret lần nữa). Tính là một lệnh gọi `handoff` vào `daily_llm_limit` (ghi ở `memory_extract_runs`). Bỏ qua và giữ phần tự động khi: tool tắt, repo tắt nội dung phiên, phiên không có prompt, hết giới hạn ngày, tool chưa cài/đăng nhập hoặc trả lời hỏng. Không bao giờ tự chạy.

## 11. Nghiệm thu
1. US-H1 thật trên `admin-portal`: phiên mới ở tài khoản khác trả lời đúng mục tiêu và bước tiếp theo ở câu đầu, không cần anh giải thích.
2. Hết credit giữa lượt (giả lập `turn.error`): bản bàn giao có trạng thái *bị ngắt* và prompt cuối.
3. Kiro → Cursor cùng nhánh nhận cùng bản bàn giao.
4. Repo tắt bàn giao: không có file, không inject, `resume_context` trả rỗng.
5. Test: không có secret mẫu nào trong `handoffs`, file mirror hay output hook; hook khởi động luôn exit 0 và ≤ 2 KB.

## 12. Đã chốt (27/11/2026)
- Q1. Tự đưa bản bàn giao vào phiên mới qua hook: mặc định theo `defaults.inject` trong `acc.config.yaml` (`on` hoặc `off`, mặc định `off`); cài đặt riêng của từng repo (`acc handoff inject on|off --workspace <id>`) thắng.
- Q2. Mạch việc: **repo + nhánh** (mặc định; anh không chọn khác).
- Q3. **Không** ghi mirror vào repo; chỉ lưu `~/.acc/handoff/`. Bỏ `.agents/handoff/` ở §6 và §7.
- Q4. **Mọi bước chạy tự động**: tạo/cập nhật bàn giao, phát hiện phiên bị ngắt, đưa vào phiên mới, đều không cần anh gõ lệnh. Lệnh CLI chỉ để xem/sửa tay. `acc sync`/`acc hooks install` tự cài hook bàn giao cho 4 repo; daemon/ingest tự chạy (không phụ thuộc dashboard đang mở).

## 13. Hướng tiếp theo (spec riêng)
Dùng dữ liệu phiên để đề xuất rule/skill: gom các lần anh sửa agent lặp lại thành đề xuất rule, gom lỗi lặp lại thành skill; anh duyệt rồi ACC sync. Chạy bằng agent trên máy, không gửi dữ liệu ra ngoài.
