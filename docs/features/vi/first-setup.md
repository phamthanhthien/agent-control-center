---
title: Lần đầu setup
order: 2
icon: flag
summary: Thứ tự setup ACC trên máy đã có lịch sử chat của agent: cài, đăng ký repo, sao lưu, nhập phiên cũ, backfill file, nhập memory, gán thư mục lạ, cài hook.
---

# Lần đầu setup

Làm các bước này một lần, theo đúng thứ tự, trên máy đã có lịch sử chat của Cursor, Kiro, Claude Code hoặc Codex. Thứ tự quan trọng: phiên nhập về chỉ vào đúng workspace khi repo đã đăng ký trước khi nhập. Mỗi bước nêu trang có tài liệu đầy đủ.

## 1. Cài, init và đăng ký các repo

Cài ACC toàn cục, ghi thông tin máy, rồi chạy `acc sync` trong từng repo bạn đã làm việc. Lần sync đầu đăng ký repo vào `acc.db`, nhờ đó phiên nhập về tìm được workspace của nó. `acc sync --user` cài một entry MCP trong thư mục home cho mọi repo, nhưng không đăng ký repo, nên không thay được sync từng repo.

```sh
npm i -g @ptthien/acc
acc init
acc sync ~/work/repo-a
acc sync ~/work/repo-b
```

- **Menu:** trong terminal, `acc init` hỏi bạn muốn cài các công cụ nào (công cụ tìm thấy được tick sẵn). Dùng `acc init --no-menu` để chỉ dựa vào dò tìm, ví dụ trong script
- **Mở ở đâu:** [Workspaces](/workspaces), nút **Add workspace** đăng ký repo ngay trên dashboard
- **CLI / MCP:** `acc init`, `acc sync [repo]`, `acc sync --user`, `acc target enable claude-code` và `acc target enable codex` nếu bạn dùng các công cụ đó, và `acc target enable hermes` cho Hermes Agent (`acc init` chỉ bật các công cụ nó tìm thấy trên máy, mặc định là Cursor và Kiro nếu có; công cụ đang tắt không hiện ở đâu trong dashboard). Xem [Cài đặt](./install.md)
- **Cài đặt:** `ACC_HOME` đổi thư mục dữ liệu (mặc định `~/.acc`). Worktree của một repo đã đăng ký được gán về repo đó
- **Giới hạn:** Repo bỏ sót ở bước này không mất: phiên của nó được nhập vào `unassigned` và bước 6 đăng ký sau. Đừng setup ACC bằng `npx`: đường dẫn nó ghi trỏ vào cache của npx

## 2. Sao lưu database

Lệnh nhập chỉ thêm dòng, nhưng có bản sao lưu thì quay lại dễ. Lệnh chép `acc.db` sang file `.bak` có dấu thời gian cạnh nó và in tên file.

```sh
acc db backup
```

- **Mở ở đâu:** Không có
- **CLI / MCP:** `acc db backup [--with-content]`
- **Cài đặt:** `--with-content` chép luôn kho nội dung phiên (prompt, câu trả lời, output của tool)
- **Giới hạn:** Bản chép là `~/.acc/acc.db.<thời gian>.bak` theo mặc định, chỉ bạn đọc được. Hãy chép sang nơi khác nếu muốn an toàn khi hỏng ổ đĩa

## 3. Nhập lịch sử chat

ACC đọc lịch sử mà mỗi agent tự giữ, chỉ đọc (file SQLite được chép ra trước). Nguồn: Cursor IDE (`cursor`), Cursor CLI (`cursor-cli`), Kiro IDE (`kiro-ide`), Kiro CLI (`kiro`), Claude Code (`claude`), Codex (`codex`) và Hermes Agent (`hermes`, `state.db` trong `HERMES_HOME`, mặc định `~/.hermes`, cùng các profile đặt tên). Một chuỗi nén của Hermes là một phiên. Xem trước bằng `--dry-run`: không ghi gì, chỉ in số lượng theo từng nguồn. Sau đó chạy thật, và thêm `--extract` để biến phiên thành memory ngay trong lượt chạy đó.

```sh
acc sessions import --from all --since 90d --dry-run
acc sessions import --from all --since 90d
acc sessions import --from all --since 90d --extract
```

Lệnh cuối bỏ qua những gì lệnh thứ hai đã nhập và rút trích memory từ tất cả. `--extract` luôn chạy tầng luật. Tầng LLM chỉ chạy khi hạn mức ngày của workspace còn. `--no-llm` tắt tầng LLM cho lượt này, còn `--llm-cap kiro=10,cursor=5` giới hạn số lần gọi LLM của từng provider trong lượt này. Phiên mà cap hoặc hạn mức ngày để lại sẽ chờ ở hàng đợi cho lượt rút trích định kỳ hoặc `acc memory extract`.

- **Mở ở đâu:** [Sessions](/sessions). Phiên nhập về được đánh dấu là imported
- **CLI / MCP:** `acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since <date|30d>] [--dry-run] [--with-thinking] [--json] [--extract [--no-llm] [--llm-cap kiro=10,cursor=5]]`
- **Cài đặt:** `--since` nhận ngày (`2026-09-01`) hoặc khoảng (`12h`, `90d`, `2w`). `ACC_HOME` phải giống bước 1
- **Giới hạn:** Chạy lần hai không thêm gì: một cuộc chat được nhận lại bằng id mà công cụ của nó đặt. Cuộc chat hook đã ghi thì để cho hook. Phiên đang chạy (vừa được chạm trong 10 phút), phiên ở thư mục tạm và phiên không có prompt bị bỏ qua, báo cáo đếm từng lý do. Sub-agent được nhập thành phiên riêng, xem bên dưới. `CLAUDE_CONFIG_DIR` và `CODEX_HOME` đổi thư mục ACC đọc cho Claude Code và Codex

### Sub-agent, token và suy nghĩ

- **Sub-agent:** Claude Code ghi mỗi lượt chạy sub-agent vào file riêng (`agent-<id>.jsonl` cạnh file phiên, hoặc `<phiên>/subagents/agent-<id>.jsonl` ở bản mới hơn). Codex ghi sub-agent thành một file rollout riêng có `source.subagent` (`thread_spawn` có phiên cha, hoặc `review`, `compact`). Mỗi lượt chạy được nhập thành một phiên riêng, nối với phiên cha bằng id gốc của công cụ. Trang Sessions mặc định chỉ liệt kê phiên cấp trên cùng; nút **Hiện sub-agent** (hoặc `acc sessions --subagents`) liệt kê cả sub-agent, có huy hiệu Sub-agent. Trang chi tiết của phiên cha có danh sách thu gọn các lượt chạy sub-agent kèm liên kết, trang của sub-agent có liên kết về phiên cha. Cursor và Kiro không ghi sub-agent thành phiên riêng trong lịch sử, nên không có gì để nối.
- **Token:** Claude Code ghi `usage` ở từng tin nhắn của assistant (một tin nhắn nằm trên nhiều dòng, ACC chỉ đếm một lần theo `message.id`). Codex ghi tổng ở sự kiện `token_count` cuối cùng. ACC lưu tổng theo phiên (vào, ra, đọc cache, ghi cache, suy luận), hiện ở trang chi tiết và cột Tokens của `acc sessions`, `acc sessions show`. Với Codex, phần cache được tách khỏi số token vào và token suy luận đã nằm trong token ra. Nguồn không ghi số liệu thì để trống, ACC không điền số 0 hay số ước lượng. Kiro CLI có trường token nhưng toàn 0 nên không được đọc. Phiên đã nhập trước đây được điền token ở lần `acc sessions import` kế tiếp (chỉ đọc lại file một lần).
- **`--with-thinking` (mặc định tắt):** nhập thêm khối `thinking` của Claude Code và bản tóm tắt reasoning của Codex thành nội dung loại `thought`, hiển thị thu gọn trong trang chi tiết. Nội dung reasoning mã hoá của Codex không bao giờ được đọc. Phần suy nghĩ không đi vào rút memory. Lưu ý riêng tư và dung lượng: suy nghĩ có thể chứa mã, đường dẫn và bí mật mà phản hồi không có, nên cùng bộ lọc che bí mật và `<private>` được áp dụng, nhưng bạn vẫn nên chỉ bật khi cần. Dung lượng thường tăng đáng kể so với chỉ prompt và phản hồi (suy nghĩ của Claude dài hơn phản hồi), và nằm trong `~/.acc/content/` chịu cùng thời hạn lưu 30 ngày. Chạy lại không có cờ này không xoá suy nghĩ đã nhập, và phiên đã nhập thì không được đọc lại để thêm suy nghĩ.

## 4. Backfill file đã chạm

Phiên cũ chưa có số liệu theo file. Lệnh này điền danh sách **Files touched** từ các sự kiện của phiên và từ git.

```sh
acc sessions backfill-files --since 90d
```

- **Mở ở đâu:** [Sessions](/sessions), khối **Files touched** của một phiên
- **CLI / MCP:** `acc sessions backfill-files [--session <id>] [--since <date|30d>] [--dry-run]`
- **Cài đặt:** Không có
- **Giới hạn:** `--dry-run` không ghi gì. `--session <id>` chỉ xử lý một phiên. Xem [Phiên làm việc](./sessions.md)

## 5. Nhập memory từ file của repo

Đưa vào những gì repo đã tự nói về mình: `AGENTS.md`, các rule và file steering của Kiro. Bạn cũng có thể nhập file đã export trước đó hoặc file tự viết. Cả hai lệnh chỉ in bản xem trước cho tới khi bạn thêm `--yes`.

```sh
acc memory import --from-repo repo-a
acc memory import --from-repo repo-a --yes
acc memory import notes.md --repo repo-a --yes
```

- **Mở ở đâu:** [Memory](/memory), nút **Import and export**
- **CLI / MCP:** `acc memory import --from-repo [<id>] [--yes]`, `acc memory import <file> [--format markdown|acc-json|agentmemory] [--scope s] [--type t] [--repo <id>] [--yes]`
- **Cài đặt:** `--from-repo` không kèm id thì dùng repo bạn đang đứng. Truyền id (tên thư mục) để chạy từ chỗ khác
- **Giới hạn:** Mục trùng được gộp, không thêm hai lần. Lặp `--from-repo` cho từng repo. Xem [Trí nhớ dài hạn](./memory.md)

## 6. Gán phiên chạy trong thư mục lạ

Phiên nhập từ thư mục không thuộc repo nào đã đăng ký được giữ ở `unassigned`, kèm thư mục của nó. Liệt kê các thư mục rồi đăng ký từng thư mục quan trọng. Đăng ký sẽ chuyển các phiên sang repo và cho tầng luật đọc ngay. Repo chưa đăng ký cũng cần `acc sync` để có rule, cấu hình MCP và hook.

```sh
acc memory unassigned
acc memory unassigned register ~/work/old-project
acc sync ~/work/old-project
```

- **Mở ở đâu:** [Memory → Settings](/memory/settings), khối **Imported sessions in unknown folders**. Xem các mục mới ở trang [Memory](/memory) rồi duyệt hoặc từ chối
- **CLI / MCP:** `acc memory unassigned [--json]`, `acc memory unassigned register <folder>`, `acc sync [repo]`, `acc memory approve|reject <id>`
- **Cài đặt:** Chỉ đăng ký được thư mục còn trên máy này. ACC thay nó bằng gốc git. Mặc định chỉ memory đã xác nhận được nạp vào phiên mới
- **Giới hạn:** Chính lệnh `register` chuyển các phiên. Chạy lại lệnh nhập không chuyển chúng vì nó nhận ra phiên bằng id nên không thêm gì. Chỉ chạy lại lệnh nhập sau này để lấy những cuộc chat mới kể từ lần trước. Tầng LLM của các phiên đã chuyển chờ `acc memory extract` và hạn mức ngày

## 7. Cài hook cho phiên mới

Từ giờ hook ghi từng phiên mới ngay khi nó xảy ra. `--all` bao mọi repo đã đăng ký. Mặc định cài cho Cursor và Kiro. Dùng `--target` để chỉ thêm công cụ khác.

```sh
acc hooks install --all
acc hooks install --all --target cursor,kiro,claude-code,codex
acc hooks status
```

- **Mở ở đâu:** [Sessions](/sessions), nút **Install hooks** hiện khi chưa có hook nào
- **CLI / MCP:** `acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--dry-run]`, `acc hooks status`
- **Cài đặt:** `--target` nhận `cursor`, `kiro`, `claude-code`, `codex`, cách nhau bằng dấu phẩy
- **Giới hạn:** Chạy lại `acc hooks install` sau khi nâng cấp gói ACC. Xem [Hook và ingest](./hooks.md)
