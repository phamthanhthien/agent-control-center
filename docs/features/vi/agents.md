---
title: Agent và chat ACP
order: 6
icon: bot
summary: Chạy Kiro, Cursor, Claude Code, Codex hoặc Hermes Agent từ dashboard hoặc `acc run` qua Agent Client Protocol, xem từng bước và duyệt hành động rủi ro.
---

# Agent và chat ACP

ACC có thể mở một agent trong một repo, nhận prompt của bạn, cho bạn xem từng bước và hỏi bạn trước khi agent làm việc rủi ro. Việc này chạy qua Agent Client Protocol (ACP) và là tính năng thử nghiệm, mặc định tắt. Mọi phiên ACP được ghi vào [Sessions](/sessions) như phiên thường.

## Library Agents và trang Agents

Mô tả: Hai thứ cùng tên "Agents" khác nhau. Trang **Library › Agents** liệt kê hồ sơ subagent trong `registry/agents/`. Hiện ACC chỉ ghi một loại file cho chúng: `.claude/agents/<name>.md` cho Claude Code, và chỉ với workspace đã bật (xem mục "Role preset" bên dưới). Kiro, Codex, Cursor và AGENTS.md chưa có file agent, và bảng adapter trên trang đó mô tả kế hoạch chứ không phải file đang được ghi. Trang **Agents** (`/console`) là nơi chạy agent thật và chat, chỉ có khi bật `experimental.acp`.

- **Mở ở đâu:** Hồ sơ: [Agents](/library/agents), menu **Library** → **Định nghĩa agent**. Chat: [Chat trực tiếp](/console), tab **Chat trực tiếp** của **Sessions** (chỉ hiện khi `experimental.acp` bật).
- **CLI / MCP:** `acc agent new <id> [--role <roleType>]` tạo hồ sơ mới trong `registry/agents/`. Mọi thao tác khác với hồ sơ nằm dưới `acc agent` (xem "Role preset"). Chạy agent: `acc run` (xem mục riêng).
- **Cài đặt:** Adapter bật cho cả máy ở [AI tools](/settings/ai-tools). Nút **New agent** ở Library ghi `Coming later`.
- **Giới hạn:** Khi `experimental.acp` tắt, `/console` chỉ hiện bản mockup bố cục tên **Agent console**, có ghi chú `Later phase`: không chạy gì và không ghi phiên.

## Role preset: model và effort cho từng agent

Mô tả: Role preset là một hồ sơ agent có thêm model, mức effort, cờ chỉ-đọc và model cố vấn. ACC kèm sáu preset: `planner` (model mạnh, effort high, chỉ đọc), `worker` (cân bằng, medium, được ghi file, cố vấn mạnh), `explorer` (nhanh, low, chỉ đọc), `researcher` (nhanh, medium, chỉ đọc, có web), `advisor` (mạnh, high, chỉ đọc, chỉ gọi khi cần) và `reviewer` (kế thừa phiên). Model là một tier, `fast`, `balanced`, `strong`, hoặc một id model nguyên văn. Mỗi tool nhận tier theo cách viết riêng: Claude Code `haiku`, `sonnet`, `opus`; Kiro `claude-haiku-5.5`, `claude-sonnet-5.5`, `claude-opus-5.5`. Codex và Cursor không có id dựng sẵn: đặt `tiers.codex.balanced` trong `roles.yaml` hoặc ghi id nguyên văn. Effort là `low`, `medium`, `high`, `xhigh` hoặc `max`; Codex không có `max` (ACC gửi `xhigh`), Cursor không có `xhigh` lẫn `max` (ACC gửi `high`), cả hai đều kèm cảnh báo.

Các lớp, từ thấp lên cao: mặc định theo loại vai trò, file registry `registry/agents/<tên>.md`, file team nếu có team đang dùng (xem "Vị trí trong team và file team" bên dưới), lớp máy của bạn rồi lớp workspace, hai lớp sau nằm trong `<ACC_HOME>/roles.yaml`. Mỗi lớp ghi đè từng trường; danh sách thì thay hẳn danh sách ở lớp dưới. `acc agent list` đánh dấu trường đặt ở lớp máy hoặc workspace, `acc agent show` nêu lớp của từng trường. Một vai trò cũng có thể chỉ được định nghĩa trong `roles.yaml` (cần `description`, còn `prompt` là nội dung).

Hai đầu ra. **Cờ khởi chạy:** `acc agent flags worker --tool claude-code` in `--model sonnet --effort medium --advisor opus`; với Kiro in `--model claude-sonnet-5.5 --effort medium`, với Codex in `-m <id> -c model_reasoning_effort="medium"` (thêm `-s read-only` cho vai trò chỉ đọc). Dán chúng sau lệnh của tool. Cảnh báo in ra stderr. **File agent của Claude Code:** `acc agent enable` bật `.claude/agents/<role>.md` cho workspace hiện tại (`acc agent sync` hoặc bất kỳ `acc sync` nào sẽ ghi). Mỗi file bắt đầu bằng `---`, rồi một dòng chú thích `# Managed by agent-control-center (agent <role>)...`, rồi frontmatter mà Claude Code đọc (`name`, `description`, `tools`, `disallowedTools`, `model`, `effort`). ACC chỉ thay hoặc xoá file như vậy khi hash vẫn khớp với lần ACC ghi và dấu đánh dấu còn nguyên. File do bạn viết, trùng tên hay không, không bao giờ bị ghi đè hay xoá: nó được báo là `kept-unmanaged`, còn vai trò có `name` đã bị file khác khai báo được báo là `name-conflict`. File bạn đã sửa giữ nguyên với trạng thái `kept-modified` và hiện là drift, cho tới khi bạn truyền `--force-agents` (chỉ áp dụng cho file còn dấu đánh dấu).

- **Mở ở đâu:** [Library › Agents](/library/agents) liệt kê hồ sơ (chỉ đọc). Mọi thứ còn lại dùng dòng lệnh.
- **CLI / MCP:** `acc agent list`, `show`, `new --role`, `set`, `unset`, `flags`, `export`, `enable`, `disable`, `sync` (xem [CLI](./cli.md)). Không có tool MCP.
- **Cài đặt:** `<ACC_HOME>/roles.yaml` (xem [Settings](./settings.md)). Xuất file theo từng workspace và tắt cho tới khi chạy `acc agent enable`.
- **Giới hạn:** Chỉ Claude Code có file agent. Advisor là tuỳ chọn cấp phiên của Claude Code (`--advisor`): file subagent không đặt được, còn Kiro, Codex và Cursor không có advisor. Chỉ-đọc được ép buộc với Claude Code (`--tools` và `disallowedTools`) và Codex (`-s read-only`), chỉ mang tính khuyến nghị với Kiro và Cursor (có cảnh báo). Lệnh shell vẫn có thể ghi file trong vai trò chỉ đọc. Cờ Cursor chưa được kiểm thử, cờ Codex lấy từ tài liệu chứ chưa chạy thật. Biến môi trường thắng ACC: `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_SUBAGENT_MODEL` cùng `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`, `ANTHROPIC_MODEL` và `ANTHROPIC_DEFAULT_*_MODEL`; ACC chỉ cảnh báo. ACC không đọc cài đặt riêng của tool (`availableModels`), nên model mà tool loại ra sẽ lỗi khi tool khởi động. Id model chỉ được kiểm tra cú pháp, không đối chiếu với danh sách của tool. `roles.yaml` không hợp lệ bị bỏ qua toàn bộ và được báo bởi `acc agent list`, `acc lint` và `acc doctor`; khi đó `acc sync` không ghi và không xoá file agent nào.

## Vị trí trong team và file team

Mô tả: Một vai trò có thể có **vị trí** cho biết nó đứng đâu trong một team: `chief` (dẫn dắt, chạy như session chính, mặc định bậc `strong` và effort `high`), `director` (phụ trách một phần, `balanced` và `medium`) hoặc `specialist` (làm một bước hẹp, `fast` và `low`). Vị trí chỉ điền `model` và `effort` ở chỗ chưa lớp nào đặt, và nó thay mặc định của loại vai trò; `readOnly`, tool và advisor vẫn lấy từ loại vai trò. Vai trò không có vị trí không thuộc team nào và chạy như trước. ACC kèm năm vai trò khởi đầu, gồm hai chuyên gia chỉ đọc được mô tả bên dưới và `chief` (loại planner), `director` và `specialist` (loại worker); sáu preset ở trên không có vị trí. **File team** là file YAML đặt vị trí và vai trò cho những người làm cùng nhau: `schemaVersion: 1`, `id`, `title`, rồi tuỳ chọn `roles:` (cùng trường với một vai trò trong `roles.yaml`, thêm `position` và `prompt`), `tiers:` (model id theo tool, ví dụ cho Codex) và các giới hạn có kiểm tra `limits: { maxLive: 1 đến 3 }`, `watchdog: { stuckMinutes: 2 đến 120 }`. Nó chỉ chứa dữ liệu: không hook, MCP server hay rule. `acc team use <id|file|url>` cho xem các vai trò đã gộp, thay đổi so với vai trò của bạn và mọi prompt trước khi áp dụng, còn `acc team show` in lại.

Khi có team đang dùng, các lớp từ thấp lên cao là: mặc định của loại vai trò và vị trí, registry, **file team**, lớp máy của bạn, lớp workspace của bạn. `roles.yaml` của bạn luôn thắng, nên team không bao giờ lấy mất model hay lựa chọn chỉ-đọc bạn đã đặt. `tiers:` cũng theo thứ tự đó: có sẵn, team, máy. `acc agent list` và `acc agent show` đánh dấu trường do team đặt bằng `[team]` và hiện vị trí. Team được chọn bằng khoá `team:` trong `roles.yaml`, cho cả máy hoặc dưới `workspaces.<id>`; team được nêu tên nhưng thiếu hoặc không hợp lệ sẽ được báo và các vai trò gộp mà không có nó.

- **Mở ở đâu:** Trong Library → Agents, chọn không gian làm việc và nhóm. Kiểm tra vị trí, lời nhắc và mô hình của từng công cụ trước khi áp dụng. Cảnh báo cho biết khi nào công cụ dùng mô hình mặc định.
- **CLI / MCP:** `acc team list`, `acc team use`, `acc team show` (xem [CLI](./cli.md)), và `acc agent list|show` để xem vị trí. MCP `start_session` (tham số `role` tùy chọn) và `list_team_roles` (xem [MCP](./mcp.md)).
- **Cài đặt:** `<ACC_HOME>/teams/<id>.yaml` (file), `team:` trong `<ACC_HOME>/roles.yaml` (lựa chọn), và `team_mode` của workspace (`off` \| `on`) trong `acc.db`. Không đọc gì từ repo.
- **Giới hạn:** Khi `team_mode` bật, `start_session` bắt buộc có `role`; phiên chính không có vai trò được coi là `chief`, director chỉ được mở specialist, specialist không mở ai. Model của phiên con được đặt qua ACP khi agent có lựa chọn; nếu không, kết quả ghi `requested …, running default`. File team có thể đặt ngưỡng watchdog riêng cho workspace. Codex và Cursor không có id bậc dựng sẵn, nên bậc của một vị trí thành `inherit` kèm cảnh báo cho đến khi `tiers:` nêu một model. Năm vai trò khởi đầu được xuất thành file agent Claude Code như mọi vai trò đã bật khi workspace bật xuất file; giới hạn bằng `--only` hoặc tắt bằng `acc agent set`. File team lớn hơn 256 KB, hoặc URL không phải HTTPS, bị từ chối. Đọc team từ home repo dùng chung chưa có.

Hai chuyên gia chỉ đọc `explore` và `verifier` chạy ở bậc fast và balanced. Verifier báo PASS hoặc FAIL, kèm lệnh, mã thoát và các dòng kết quả liên quan cho từng mục. Vai trò có `readOnly: true` và tool shell có thể khai báo `commands`. Chính sách verify của ACP cho phép gọi trực tiếp các chương trình trong danh sách. Verifier mặc định dùng pnpm, npm, npx và node. Các chương trình này có thể ghi file. [Watchdog phiên](./sessions.md) báo khi file đang được Git theo dõi có thay đổi mới trong lượt kiểm tra.

## Công tắc experimental.acp

Mô tả: Công tắc bật toàn bộ phần chạy agent: trang Agents, tab **Chat trực tiếp** của Sessions, huy hiệu duyệt ở mục **Sessions** trên thanh bên, các thao tác của trang chat và lệnh `acc run`. Trạng thái nằm trong `<ACC_HOME>/machine.yaml` (khoá `experimental.acp`). Chưa bật thì mọi nơi trả thông báo hướng dẫn bật.

- **Mở ở đâu:** Công tắc **Run agents from the dashboard** ở [Display](/settings/display) (menu **Settings** → **Display**).
- **CLI / MCP:** `acc experimental acp on|off|status`.
- **Cài đặt:** Khoá `experimental.acp` trong `machine.yaml`. Mặc định tắt (thiếu khoá cũng là tắt).
- **Giới hạn:** Cần chạy `acc init` trước: chưa có `machine.yaml` thì không bật được (`Run acc init first.`). Mọi thao tác chat và duyệt trên web chỉ nhận yêu cầu từ `127.0.0.1`.

## Bắt đầu phiên agent

Mô tả: Cột trái của trang Agents nằm đúng vị trí và có cùng độ rộng với cột điều hướng phụ của Library và Settings. **New session** mở biểu mẫu. **Repository** là danh sách có ô tìm: mỗi dòng có tên workspace, đường dẫn ngắn (`~/Personal/acc`), nhánh đang checkout và số file chưa commit. Thẻ bên dưới cho biết đường dẫn đầy đủ, nhánh, số commit trước/sau remote, và cảnh báo khi đã có phiên khác đang chạy trong cùng thư mục. **Workspace** có ba ô: **Current checkout** (kèm nhánh và thay đổi), **New worktree** (chọn nhánh gốc, sửa được tên nhánh mới) và **Existing worktree** (chọn một worktree có sẵn của repo; chỉ nhận thư mục do `git worktree list` liệt kê). **Agent** là một hàng thẻ có trạng thái từng agent (`Ready`, `Not installed`). Bên dưới có ô **Model** (các model agent từng trả lời; `Default model` để agent tự chọn) và công tắc **Read-only** cho tin nhắn đầu. Dòng phía trên **Start session** nói rõ việc sắp làm, ví dụ `Kiro will work in ~/Personal/acc on main.` `⌘ Enter` bắt đầu phiên ở bất cứ đâu trong biểu mẫu, và biểu mẫu nhớ repo, agent, kiểu workspace và công tắc chỉ đọc lần trước. Cột phải liệt kê các phiên gần đây và các repo hay dùng.

- **Mở ở đâu:** [Agents](/console) → **New session**.
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex|hermes> "<prompt>" [--workspace <path>]`.
- **Cài đặt:** Biến `ACC_ACP_<ID>` (ví dụ `ACC_ACP_KIRO`) thay lệnh khởi động agent bằng một dòng lệnh tách theo dấu cách. Lựa chọn lần trước được lưu trong trình duyệt (`acc.console.start` trong localStorage).
- **Giới hạn:** Prompt tối đa 20 000 ký tự. Workspace phải là repo đã đăng ký. Agent chỉ liệt kê model khi đang chạy. Khi biểu mẫu mở ra, ACC chạy agent đã chọn ở nền (thư mục tạm, không ghi phiên, hết hạn sau 8 giây, đóng tiến trình sau đó) và hỏi danh sách model, nên ô chọn hiện trạng thái đang tải và không bao giờ chặn nút Start. Kết quả được lưu theo từng agent 24 giờ trong tiến trình máy chủ; nút làm mới cạnh ô chọn hỏi lại. Ô chọn gộp danh sách này với các model agent từng trả lời ở phiên trước, và lặng lẽ dùng các model cũ khi việc dò thất bại. Cột trái liệt kê 60 phiên ACP gần nhất, cộng tối đa 60 phiên đã lưu trữ.

## Một worktree cho mỗi phiên

Mô tả: Để nhiều phiên cùng chạy trên một repo mà không ghi đè lên nhau, **New session** có mục **Workspace** với hai lựa chọn. **Current checkout** là cách cũ: agent sửa thẳng thư mục repo. **New worktree** tạo một thư mục git riêng bằng `git worktree add -b <nhánh> <đường dẫn> <gốc>`; agent chạy với thư mục đó làm `cwd`, nên mọi thao tác ghi bị giới hạn trong worktree. Mặc định là **New worktree** khi dashboard này đang chạy một phiên khác trong cùng repo. Hai ô kèm theo: **Branch name** (điền sẵn `acc/<slug-của-prompt>-<4 ký tự>`) và **Base ref** (để trống là HEAD hiện tại). Worktree nằm ở `<repo>/.worktrees/acc-<mã ngắn>` và thư mục `.worktrees/` được thêm vào `.git/info/exclude`, không đụng `.gitignore`. ACC ghi `base_sha` (commit lúc bắt đầu) và nhánh vào phiên.

Header của phiên có huy hiệu nhánh, trạng thái worktree (`Open`, `Kept`, `Merged`, `Discarded`) và đường dẫn kèm nút sao chép. Khi phiên đã kết thúc, menu **Worktree** có ba việc:

- **Keep**: giữ nguyên thư mục và nhánh, chỉ ghi lại quyết định.
- **Merge into base**: gộp nhánh vào nhánh gốc trong checkout chính (fast-forward nếu được, không thì tạo merge commit). Cần checkout chính đang ở nhánh gốc và sạch, và worktree không còn thay đổi chưa commit. Gặp xung đột thì dừng, huỷ merge để checkout như cũ và liệt kê các file xung đột; ACC không bao giờ tự giải quyết.
- **Discard…**: hộp xác nhận. Nếu worktree còn thay đổi chưa commit, ACC từ chối trừ khi bạn tick **Discard uncommitted changes**. Nhánh được giữ trừ khi bạn tick thêm ô xoá nhánh.

Nút **Worktrees** ở cột trái mở bảng dọn dẹp: các phiên còn worktree chưa gộp hay bỏ, kèm trạng thái sạch/bẩn và số commit trước/sau nhánh gốc. ACC không bao giờ tự xoá worktree hay nhánh.

Tệp tuỳ chọn `.acc/worktree.json` của repo: `{ "copy": [".env.local"], "setup": "npm ci" }`. Các file trong `copy` được chép từ repo vào worktree sau khi tạo (đường dẫn ra ngoài repo bị bỏ qua), rồi `setup` chạy trong worktree trước khi agent khởi động. Kết quả hiện trong dòng thời gian của phiên như một lệnh shell tên `worktree setup`.

- **Mở ở đâu:** [Agents](/console) → **New session** → **Workspace**. Menu **Worktree** ở header phiên đã kết thúc. Nút **Worktrees** ở cột trái.
- **CLI / MCP:** Không có. `acc run` luôn chạy trong thư mục hiện tại.
- **Cài đặt:** `.acc/worktree.json` trong repo (`copy`, `setup`). Cột `worktree_path`, `base_ref`, `base_sha`, `worktree_state` của `agent_sessions` lưu trạng thái.
- **Giới hạn:** Repo phải là một repo git thật có ít nhất một commit. Không tự xoá worktree hay nhánh. Không push, không tạo PR, không cấp cổng mạng riêng cho từng worktree. Lệnh `setup` chạy bằng shell với quyền của bạn và chạy xong mới tới agent, nên đầu ra được ghi vào phiên sau khi phiên mở chứ không hiện từng dòng lúc chạy. Merge và Discard chỉ dùng được khi dashboard này không còn chạy phiên đó.

## Chat và điều khiển phiên

Mô tả: Chọn một phiên ở cột trái để chat. Mỗi dòng có tiêu đề, rồi repo và nhánh hoặc worktree phiên làm việc, rồi agent và thời gian. Cột này thu gọn thành một dải hẹp vẫn giữ **New session**, **Worktrees** và nút mở rộng (nút ở đầu cột, hoặc `Alt+Shift+L`; lựa chọn được lưu trong trình duyệt). Nút **Worktrees** có tooltip nói rõ nó mở gì.

Khung chat có chiều cao cố định: header và ô nhắn tin đứng yên, chỉ dòng thời gian cuộn. Follow, Auto-scroll và Full screen hoạt động như ở trang phiên. Câu trả lời hiện dần trong lúc agent viết (xem "Câu trả lời tới trang thế nào" bên dưới).

Ô nhắn tin là một thẻ bo tròn. Enter để gửi, Shift+Enter xuống dòng, `⌘ Enter` cũng gửi. Enter không bao giờ gửi khi bộ gõ đang ghép chữ (Telex, Pinyin, Kana), nên phím Enter xác nhận chữ chỉ xác nhận chữ. Dòng gợi ý phím chỉ hiện khi ô đang được chọn. Ô cao dần theo nội dung tới 40% cửa sổ rồi cuộn. `@` mở menu các agent và file trong thư mục phiên (chỉ tên, lấy từ `git ls-files`). Thanh công cụ trong thẻ có, bên trái, ô chọn agent (biểu tượng, tên, và danh sách kèm trạng thái: `Joined`, `Not joined yet: joins on your first message`, `Not installed`, `Off in settings`, và model khi biết), ô chọn model và menu duyệt (**Ask before changes** hoặc **Read-only**, thay cho ô Read-only cũ). Bên phải là vòng tròn mức dùng cửa sổ ngữ cảnh khi agent có báo, và nút Gửi tròn, biến thành nút Dừng vuông khi lượt đang chạy (giống Cancel turn). Phía trên thẻ có dải `N files changed` với nút **Review** mở bảng Changes. Khi phiên không nhận tin, thẻ ghi rõ lý do (chờ duyệt, đang làm, đã kết thúc, do tiến trình khác chạy). Tin nhắn chưa gửi được giữ theo từng phiên trong trình duyệt. **Stop** dừng phiên, cùng các phiên con sau khi xác nhận. Phiên kết thúc vì dashboard dừng có nút **Resume**. Trạng thái: `Starting`, `Ready`, `Working`, `Waiting for approval`, `Ended`, `Error`.

Câu trả lời tới trang thế nào: agent gửi các mẩu `session/update` của ACP. Trước đây ACC chỉ ghi câu trả lời khi agent làm việc khác hoặc lượt kết thúc, nên trang thấy cả câu một lúc ở cuối. Giờ mapper đưa phần chữ đã có cho recorder tối đa mỗi 250 ms. Recorder giữ một sự kiện `agent.reply` và cập nhật tại chỗ (`meta.streaming`, `meta.partial`), rồi lưu nội dung cuối một lần khi câu trả lời xong. Luồng trực tiếp `/api/live/stream` kiểm tra cơ sở dữ liệu mỗi 100 ms khi có trang phiên đang mở (còn lại 500 ms) và gửi lại câu trả lời đã dài thêm dưới dạng `update`; trang thay chữ của câu trả lời đó.

Câu trả lời được hiển thị dạng Markdown kiểu GitHub: bảng, danh sách, danh sách việc, tiêu đề, code trong dòng, liên kết và khối code có tô màu cú pháp và nút sao chép. Bộ hiển thị là Streamdown, chỉ tải khi cần, và xử lý được đoạn còn đang viết dở (khối code chưa đóng hoặc bảng viết nửa chừng vẫn là một khối, nên bố cục không nhảy). Cách hiển thị này dùng cho câu trả lời trong dòng thời gian, chat phụ và kết quả của phiên con. Tin nhắn của bạn vẫn là văn bản thường. Mỗi câu trả lời của agent có nút **Sao chép nguyên văn**, chép đúng chữ agent viết. An toàn: HTML trong câu trả lời chỉ hiện thành chữ, không chạy; chỉ liên kết `http`, `https` và `mailto` bấm được (loại khác như `javascript:` hiện thành chữ thường); liên kết mở ở tab mới với `rel="noopener noreferrer"`; ảnh từ xa không được tải. Bảng rộng cuộn trong câu trả lời, không làm rộng cả trang. Khi bật "Ẩn tên", tên được che trong chữ đã hiển thị và trong Sao chép nguyên văn.

- **Mở ở đâu:** [Agents](/console), chọn một phiên (`?session=<id>`).
- **CLI / MCP:** Không có cho chat tiếp. `acc run` chạy một prompt rồi dừng.
- **Cài đặt:** Cột mở hay đóng: `acc.console.list`. Bản nháp: `acc.draft.<session>`. Chế độ duyệt: `acc.approval.<session>` (đều trong localStorage).
- **Giới hạn:** Chỉ gửi tin, huỷ lượt và dừng được phiên do chính dashboard này chạy. Tin nhắn tối đa 20 000 ký tự. Không có đính kèm và lệnh `/`: ACC chưa hỗ trợ đính kèm và không có lệnh phiên để liệt kê. Menu `@` liệt kê tối đa 200 file. Phiên dừng khi tắt dashboard.

## Lưu trữ và xoá phiên

Mô tả: **Archive** ẩn phiên khỏi danh sách Agents. Phiên vẫn còn ở trang Sessions và trong Insights, và **Restore** đưa nó trở lại. Bộ lọc **Archived (N)** ở đầu danh sách hiện các phiên đã lưu trữ. **Delete…** xoá phiên sau hộp xác nhận: sự kiện, tin nhắn đã lưu, file, thẻ duyệt, agent tham gia, các lần chạy lệnh và log của chúng, và các dòng `session_usage`. Mức dùng bị xoá theo phiên là có chủ ý: Insights cộng `session_usage` theo ngày, agent và workspace, nên giữ dòng của phiên đã xoá sẽ làm các tổng lệch nhau. Xoá một phiên làm tổng trong Insights giảm đúng phần dùng của nó, giống khi dọn theo hạn lưu. Phiên còn chạy được giữ lại (hãy dừng trước), phiên có worktree còn mở hoặc đã giữ cũng vậy (hãy gộp hoặc bỏ trước). Khi phiên có phiên con, hộp xác nhận hỏi có xoá luôn không; nếu không tick, chúng thành phiên độc lập. Nút chọn phía trên danh sách bật ô tick để **Archive** và **Delete…** nhiều phiên. Mỗi dòng cũng có nút lưu trữ khi di chuột, và header phiên có menu `…` với Archive và Delete.

- **Mở ở đâu:** [Agents](/console), danh sách phiên và menu `…` ở header phiên. Tự lưu trữ: [Display](/settings/display).
- **CLI / MCP:** `acc sessions archive <id...>`, `acc sessions unarchive <id...>`, `acc sessions delete <id...> [--with-children] --yes`. Id có thể là tiền tố duy nhất.
- **Cài đặt:** **Archive ended sessions** trong Display (`experimental.acpAutoArchiveDays` trong `machine.yaml`; 0 là tắt và là mặc định, tối đa 365). Dấu lưu trữ là `agent_sessions.archived_at`.
- **Giới hạn:** Chỉ phiên của trang Agents (ACP) mới lưu trữ hay xoá được ở đây. Không hoàn tác được việc xoá. Tự lưu trữ chạy khi trang Agents được đọc; phiên cha chỉ được lưu trữ khi các phiên con cũng đã kết thúc.

## Nhiều agent trong một phiên

Mô tả: Một phiên có thể có nhiều agent. Thanh công cụ của ô nhắn tin có ô chọn agent, ô chọn model (khi agent cho chọn) và menu duyệt (**Read-only**). Tin nhắn bắt đầu bằng `@kiro`, `@cursor`, `@claude`... được gửi cho agent đó và ACC bỏ phần nhắc tên. Tên không phải agent (`@types/node`) vẫn là chữ thường. Agent được khởi động lần đầu bạn nhắn cho nó, trong cùng thư mục với các agent khác. Đầu phiên liệt kê các agent đã tham gia, cho biết agent nào đang chạy và agent nào giữ lượt ghi. Mỗi lượt trong luồng có huy hiệu agent và model, thẻ duyệt ghi rõ agent nào hỏi. Agent dùng gần nhất được nhớ cho phiên.

Khi tin nhắn đến một agent đã bỏ lỡ vài lượt, ACC đặt một khối bàn giao trước tin nhắn: mục tiêu, một dòng cho mỗi lượt bỏ lỡ, hai lượt cuối đầy đủ (tối đa 4 KB), các file đã đổi và ghi chú duyệt còn mở (tổng tối đa 8 KB). Agent đã tham gia chỉ nhận các lượt sau lượt cuối của nó. Luồng hiện đúng chữ bạn viết, không hiện khối này. Nút **Bàn giao** ở đầu phiên gửi khối này kèm chỉ dẫn tùy chọn cho agent bạn chọn.

Mỗi lúc chỉ một tin nhắn có thể sửa file được chạy, dù gửi cho agent nào. Tin thứ hai phải chờ và ô nhập ghi `Đang chờ Kiro xong`. Tin **Chỉ đọc** chạy song song: ACC từ chối thay đổi và lệnh của nó mà không hỏi. **Hủy lượt** dừng mọi agent và bỏ các tin đang chờ. **Dừng** dừng tất cả agent.

- **Mở ở đâu:** [Agents](/console), chọn một phiên, rồi dùng ô chọn dưới khung nhắn hoặc nút **Bàn giao** ở đầu phiên.
- **CLI / MCP:** Không có. `acc run` chỉ chạy một agent.
- **Cài đặt:** Chỉ agent đang bật ở [AI tools](/settings/ai-tools) mới tham gia được. Dữ liệu nằm ở bảng `session_participants` của `acc.db`, và `agent_events`, `acp_permissions` có thêm cột `agent_id`.
- **Giới hạn:** Chọn model được sau khi agent đã tham gia và chỉ khi agent liệt kê model. Agent đang bận hoặc đã có tin chờ không nhận tin thứ hai. Agent không tự nói chuyện với nhau và ACC không tự chọn agent. Chỉ dashboard đã mở phiên mới gửi được cho phiên.

## Bảng Thay đổi

Mô tả: Bảng bên phải của một phiên đang mở, liệt kê mọi file phiên đã thay đổi trong thư mục của nó (đọc từ git) kèm diff của file đang chọn. Nút **Thay đổi (n)** trên đầu phiên mở bảng; phím `Alt+Shift+C` bật tắt, lựa chọn được nhớ. Thanh chia giữa chat và bảng kéo được.

- **Mở ở đâu:** Trang Agents, mở một phiên, rồi **Thay đổi (n)** trên đầu phiên (hoặc `Alt+Shift+C`).
- **Cài đặt:** Cần bật `experimental.acp`. Bảng không có cài đặt riêng; nó nhớ đóng hay mở và kiểu gộp hay chia đôi trên trình duyệt này.
- **Mốc so sánh:** Với phiên worktree là commit worktree bắt đầu (`base_sha`). Với phiên chạy trong checkout là HEAD ghi lại lúc phiên bắt đầu. Phiên cũ chưa có ghi nhận này được so với HEAD và bảng có ghi chú (commit đã làm trước đó không hiện).
- **Danh sách file:** Đường dẫn, trạng thái (A thêm, M sửa, D xóa, R đổi tên), số dòng thêm và bớt (khớp `git diff --numstat`), và một chip cho mỗi lượt đã sửa file. File git thấy đổi mà không có sự kiện sửa nào nhắc đến (lệnh shell, chương trình khác, bạn) hiện **Không rõ lượt**. File đã có thay đổi chưa commit trước khi phiên bắt đầu hiện **Đã bị sửa từ trước** để không đổ cho agent. **Cả phiên** và **Lượt cuối** lọc danh sách.
- **Diff:** Gộp hoặc chia đôi, tô màu cú pháp, đoạn không đổi giữa hai hunk gấp thành một dòng. File nhị phân hoặc trên 2000 dòng thay đổi chỉ hiện tóm tắt kèm **Vẫn tải**. File trông như chứa bí mật (`.env`, khóa) bị ẩn cho đến khi bấm **Vẫn hiện**.
- **Theo file:** **Mở trong editor** (liên kết `cursor://` hoặc `kiro://` của agent trong phiên, hoặc của agent khác đang bật có editor; ẩn nếu không có), **Chép đường dẫn**, và **Hoàn tác…** có hộp xác nhận. Hoàn tác đưa file về bản gốc, hoặc xóa file nếu bản gốc không có. Bị từ chối với file đã bị sửa từ trước phiên (sẽ làm mất phần bạn sửa).
- **Commit:** Tick file, viết nội dung rồi commit đúng các file đó. ACC gợi ý chủ đề Conventional Commit viết hoa chữ đầu (theo vị trí file và việc đã xảy ra với chúng). Nội dung được kiểm tra trước khi commit: bằng commitlint của repo nếu repo có cấu hình và đã cài `@commitlint/cli`, nếu không thì bằng kiểm tra Conventional Commits có sẵn của ACC. Lỗi được hiện ra và không có gì được commit. Git hook chạy như bình thường; hook lỗi thì hiện output của nó.
- **Tab Lịch sử:** Các commit đã làm trong thư mục phiên kể từ mốc so sánh.
- **Khi agent đang làm:** Hoàn tác và commit chờ đến khi hết lượt. Danh sách tự đọc lại (sau 500 ms) khi luồng live báo có sửa file mới hoặc hết lượt.
- **API:** `GET /api/sessions/<id>/changes`, `GET /api/sessions/<id>/changes/diff?path=<file>[&force=1]` và `GET /api/sessions/<id>/changes/history`. Chỉ nhận request cục bộ. Mọi đường dẫn phải là file git liệt kê là có thay đổi, nằm trong thư mục phiên.
- **CLI / MCP:** Không có.
- **Giới hạn:** Bảng hiện cho phiên ACP (bắt đầu từ trang này hoặc `acc run`). Bộ lọc **Lượt cuối** liệt kê file có sự kiện sửa trong lượt cuối; diff luôn so với mốc, không theo từng lượt. Chưa có stage từng hunk, bình luận inline hay pull request.

## Chạy lệnh (Smart Run)

Mô tả: Chạy test, lint, typecheck, build và dev server của repo ngay từ phiên, rồi để agent đọc kết quả. Lệnh chạy trong thư mục của phiên (worktree nếu phiên có), mỗi lệnh là một process group riêng do dashboard này khởi động. Các nút **Run** trên đầu phiên (**Dev server**, **Test**, **Lint**, **Typecheck**, **Build**, và menu **Thêm** cho phần còn lại) bắt đầu lệnh. Khối **Run** mở ngay dưới dòng thời gian, mỗi lệnh một tab: output trực tiếp (giữ 5000 dòng cuối trong bộ nhớ, toàn bộ output ghi vào file log), trạng thái (`Đang chạy`, `Đạt`, `Lỗi`, `Đã dừng`, `Quá thời gian`), mã thoát, thời lượng, **Dừng** và **Chạy lại**. Lệnh đang chạy hiện ở trạng thái được nhấn, bấm vào sẽ mở tab của nó. Dừng một phiên cũng dừng các lệnh phiên đó đã chạy.

Lệnh nào có sẵn: các script `dev` (hoặc `start`, `serve`), `test`, `lint`, `typecheck` (hoặc `check-types`, `types`, `tsc`) và `build` của `package.json` gốc, chạy bằng trình quản lý gói mà file lock chỉ ra (`pnpm run`, `yarn`, `bun run`, `npm`). Repo có `turbo.json` thì các script đó của workspace package cũng được thêm với tên `<package>:<tên>` (ví dụ `web:dev`). File `.acc/run.json` trong thư mục phiên, hoặc nếu không có thì trong repo mà worktree được tạo từ đó, thêm lệnh và thay lệnh đã dò được có cùng `id`:

```json
{ "commands": [{ "id": "test", "cmd": "npm test", "cwd": ".", "port": false, "label": "Unit tests", "timeoutMs": 900000 }] }
```

`id` dài 1 đến 40 ký tự gồm chữ, số, `-`, `_`, `:` hoặc `.`. `cwd` phải nằm trong thư mục phiên. `timeoutMs: 0` là không giới hạn. File hoặc mục hỏng bị bỏ qua và lý do hiện dưới các nút Run.

Lệnh có `"port": true` (dev server được đánh dấu như vậy) nhận một cổng trống qua biến môi trường `PORT`, chọn từ 3460 trở lên. Cổng 3456 đến 3459 không bao giờ được cấp, cổng đang có tiến trình lắng nghe cũng không. Khối Run hiện URL mà lệnh in ra (`http://localhost:<cổng>`), hoặc `http://127.0.0.1:<PORT>` nếu lệnh không in gì. Mọi lệnh dừng sau 15 phút, trừ dev server không giới hạn; `timeoutMs` đổi được cả hai.

**Send to agent (Gửi cho agent):** với lệnh lỗi hoặc quá thời gian, nút này đưa một khối vào ô tin nhắn: lệnh, mã thoát và 200 dòng output cuối (tối đa 8 KB, đã che bí mật). Bạn sửa rồi mới gửi. **Tự gửi khi lỗi** (công tắc trong khối Run, mặc định tắt, nhớ theo từng phiên trên trình duyệt này) tự gửi khối đó khi một lệnh bạn chạy ở đây bị lỗi và agent đang rảnh; agent đang bận thì khối được đưa vào ô tin nhắn.

**Agent có thể xin chạy lệnh.** MCP server của ACC trong phiên có `run_command` và `read_run_output` (xem [MCP](./mcp.md)). Yêu cầu mở đúng thẻ duyệt như lệnh shell; bạn cho phép thì mới chạy. Lần chạy hiện trong khối Run kèm ghi chú **Do agent chạy** và bạn dừng được ngay tại đó.

- **Mở ở đâu:** Trang Agents, mở một phiên: nút **Run** trên đầu phiên, khối **Run** dưới dòng thời gian (thu gọn bằng mũi tên, lựa chọn được nhớ).
- **Cài đặt:** Cần bật `experimental.acp`. `.acc/run.json` trong repo. Mỗi lần chạy: bảng `session_runs` của `acc.db` và file log `<ACC_HOME>/runs/<phiên>/<lần chạy>.log` (quyền 600).
- **API:** `GET /api/sessions/<id>/runs[?commands=1][&run=<id>&after=<dòng>]`. Chỉ nhận yêu cầu từ máy local. Khối Run đọc danh sách mỗi giây khi có lệnh đang chạy, mỗi 4 giây khi không, và không đọc khi tab bị ẩn.
- **CLI / MCP:** MCP `run_command` và `read_run_output`. Không có lệnh CLI.
- **Giới hạn:** Dừng là kết thúc process group của lệnh (`SIGTERM`, sau 3 giây `SIGKILL`; Windows dùng `taskkill /T /F`). Nếu tiến trình đã khởi động lệnh không còn (dashboard bị kill), lần chạy hiện là `Đã dừng` và ACC không gửi tín hiệu tới một pid nó không còn chắc chắn. Log không che bí mật, chỉ phần gửi cho agent mới che. Agent tìm phiên của mình qua thư mục nó chạy, nên hai phiên đang mở cùng một thư mục sẽ dùng phiên mới nhất. Không có runner từ xa và không có CI.

## Chat phụ

Mô tả: Ngăn kéo để hỏi nhanh bên cạnh một phiên mà không làm gián đoạn lượt đang chạy. Nút **Chat phụ** trên đầu phiên mở nó; phím `Alt+Shift+S` bật tắt. Nó chạy một agent riêng trong cùng thư mục (worktree của phiên nếu có). Agent này chỉ đọc: được đọc và tìm kiếm trong thư mục, mọi thứ khác bị ACC từ chối ngay, không có thẻ duyệt (sửa, xóa, di chuyển file, lệnh shell, mạng, loại hành động khác, mọi đường dẫn ngoài thư mục, và ghi file gửi thẳng qua ACC). Phiên chính vẫn chạy tiếp, không chờ agent phụ và không thấy cuộc chat phụ. Bạn chọn được bất kỳ agent nào đang bật và sẵn sàng (mặc định là agent của phiên). **Chèn vào phiên chính** dưới một câu trả lời sẽ chép nó vào ô nhắn của phiên chính, không gửi đi.

- **Mở ở đâu:** Trang Agents, mở một phiên, rồi **Chat phụ** trên đầu phiên (hoặc `Alt+Shift+S`).
- **CLI / MCP:** Không có.
- **Cài đặt:** Cần bật `experimental.acp`. Không có cài đặt riêng. Agent phụ không nhận MCP server của ACC nên không có công cụ trí nhớ.
- **Ngữ cảnh:** Câu hỏi đầu của mỗi agent phụ kèm một khối do ACC dựng, không phải agent: tiêu đề phiên, tóm tắt ngắn 3 lượt gần nhất (câu hỏi và trả lời) và danh sách file đã thay đổi. Tối đa 3 KB (tính theo byte UTF-8). Khối này gửi cho agent và không lưu vào cuộc chat phụ; cuộc chat chỉ ghi điều bạn gõ và câu trả lời của agent.
- **Dừng khi rảnh và mở lại:** Agent phụ tự dừng sau 10 phút không có câu hỏi nào đang chạy. Mở lại cuộc chat đó và hỏi tiếp sẽ khởi động agent mới trên cùng cuộc chat, kèm lại khối ngữ cảnh và các tin nhắn trước đó (6 tin cuối, tối đa 2 KB).
- **Các chat phụ trước:** Danh sách thu gọn dưới cuộc chat. **Mở** hiện một cuộc chat, **Xóa** gỡ nó (cả nội dung đã lưu) sau hộp xác nhận. Không đổi được agent của một cuộc chat sau câu hỏi đầu; dùng **Chat phụ mới** để chọn agent khác.
- **Dữ liệu:** Chat phụ là một dòng của `agent_sessions` với `kind = 'side'` và `parent_session_id` trỏ tới phiên chính (các phiên khác có `kind = 'main'`). Nó không hiện trong danh sách phiên của trang Agents và không tính là phiên đang chạy thêm trong repo. Nó có hiện ở trang Phiên như mọi phiên ACP.
- **Giới hạn:** Quy tắc chỉ-đọc áp cho những gì agent xin ACC (yêu cầu duyệt và ghi file). Agent tự sửa file mà không hỏi thì ACC không chặn được; Kiro và Cursor hỏi trước. Câu hỏi phụ cần thư mục của phiên còn tồn tại. Câu hỏi tối đa 8 000 ký tự. Agent phụ dừng khi tắt dashboard và không được resume.

## Phiên con (agent nhờ agent khác làm việc)

Mô tả: Agent trong một phiên có thể khởi động agent khác thành **phiên con**, giao việc rồi đọc câu trả lời, còn bạn vẫn nắm quyền. Agent gọi các công cụ MCP của ACC: `start_session`, `send_to_session`, `get_session_result` và `list_child_sessions` (xem [MCP](./mcp.md)). Mỗi lần `start_session` mở một thẻ duyệt trong phiên cha, như lệnh shell: **Allow once**, **Always allow in this session** hoặc **Reject**. Chưa cho phép thì chưa có gì chạy. Phiên con là một phiên riêng: nó hiện **thụt vào dưới phiên cha** trong danh sách, có timeline, ô nhắn, bảng Thay đổi và thẻ duyệt của riêng nó. Ở phiên cha, dải **Phiên con** dưới tiêu đề cho thấy từng phiên con với trạng thái trực tiếp (`Đang chờ đến lượt`, `Đang chạy`, `Chờ duyệt`, `Xong`, `Đã kết thúc`, `Lỗi`), và cuối luồng có một thẻ thu gọn được cho mỗi phiên con: agent, trạng thái, kiểu thư mục, phần đầu tin nhắn cuối, số file đã sửa, cùng các nút **Mở**, **Trả lời** và **Dừng**. Trang của phiên con có liên kết về phiên cha. Phiên con làm việc theo một trong hai cách. **Thư mục này** (`shared`) là thư mục của phiên cha. **Worktree riêng** (`worktree`) là một git worktree mới trên nhánh `acc/child-<id>`, bắt đầu từ nhánh của phiên cha nếu nó có. Phiên con cũng có thể **chỉ đọc**: ACC trả lời các lần đọc và từ chối mọi thứ khác mà không hiện thẻ.

Phiên cha nhận lại gì: `get_session_result` trả về trạng thái của phiên con, tin nhắn cuối của agent kèm tóm tắt các file nó đã sửa (tối đa 4 KB, cắt ở ranh giới ký tự, phần tóm tắt được giữ nguyên) và danh sách file. Với phiên con dùng worktree đã xong và có sửa file, kết quả còn có gợi ý gộp: xem diff rồi gộp nhánh, hoặc để bạn gộp hay bỏ worktree ở trang của phiên con. Phiên cha được dặn không tự gộp.

- **Mở ở đâu:** [Agents](/console): danh sách bên trái, dải **Phiên con** dưới tiêu đề của phiên cha, và các thẻ ở cuối luồng. Thẻ hoặc chip mở phiên con (`?session=<id>`); **Trả lời** mở nó với ô nhắn đã được focus.
- **CLI / MCP:** MCP `start_session`, `list_team_roles`, `send_to_session`, `get_session_result`, `list_child_sessions`. Không có lệnh CLI. Chúng chạy trong phiên bắt đầu từ trang này, không chạy trong `acc run` (ở đó không có gì trả lời yêu cầu).
- **Cài đặt:** Cần bật `experimental.acp`. **Cài đặt → Hiển thị → Số agent chạy cùng lúc** (hiện khi công tắc bật) ghi `experimental.acpMaxHosts` trong `~/.acc/machine.yaml`, số nguyên từ 1 đến 20, mặc định 6.
- **Giới hạn:** Độ sâu tối đa 2: phiên chính khởi động phiên con (độ sâu 1), phiên con được khởi động thêm một phiên nữa (độ sâu 2), và phiên đó không khởi động thêm được. Tối đa 3 phiên con đang chạy cho mỗi phiên. Tối đa 6 tiến trình agent trong mọi phiên cộng lại (theo cài đặt trên; agent của phiên, chat phụ và phiên con đều tính). Yêu cầu vượt giới hạn trả lỗi cho agent ngay, không hiện thẻ. **Dừng phiên cha là dừng mọi phiên con và con của chúng**, cả khi agent của phiên cha chết; nút Dừng hỏi lại khi phiên còn phiên con đang chạy. Phiên con rảnh 15 phút thì tự dừng; kết quả của nó vẫn đọc được. **Ghi trong thư mục dùng chung:** các phiên con cùng một thư mục mà được sửa file sẽ lần lượt ghi, theo thứ tự được yêu cầu, và phiên đang chờ hiện `Đang chờ đến lượt`. Phiên con chỉ đọc và phiên con có worktree riêng không bao giờ phải chờ. Phiên cha không nằm trong hàng đó: nó đang chờ phiên con. `get_session_result` và `send_to_session` chỉ chạm tới phiên con trực tiếp của agent gọi, và `send_to_session` chỉ khi phiên con còn sống và đang rảnh. Tin nhắn tối đa 8 000 ký tự. Dashboard kiểm tra lại thẻ duyệt trước khi khởi động, nên yêu cầu không có thẻ đã được cho phép của phiên đó sẽ bị từ chối. "Always allow" kéo dài bằng kết nối MCP của agent. Phiên được nhận ra qua `ACC_SESSION_ID`, biến ACC đặt trong mục MCP của mọi phiên nó khởi động; phiên cũ hơn quay về cách tìm theo thư mục.

## Duyệt hành động (approvals)

Mô tả: Agent hỏi quyền trước khi làm việc rủi ro. ACC trả lời ngay cho thao tác đọc, tìm kiếm và suy nghĩ trong thư mục của phiên. Mọi thứ khác thành một thẻ chờ bạn: sửa, xoá, di chuyển file, chạy lệnh, truy cập mạng, loại hành động không rõ, và mọi thao tác ngoài thư mục phiên. Thẻ có ba nút: **Allow once**, **Always allow in this session** và **Reject**. "Luôn cho phép" chỉ nhớ trong phiên đó, theo loại hành động (với lệnh thì theo từng chương trình, nên cho phép `git` không mở khoá `rm`), không ghi ra đĩa và không chuyển cho agent làm quyền vĩnh viễn. Thẻ đã trả lời hiện gọn kèm người quyết định.

- **Mở ở đâu:** Trang [Agents](/console). Huy hiệu số thẻ đang chờ nằm cạnh mục **Sessions** ở thanh bên và có ở mọi trang.
- **CLI / MCP:** Trong `acc run` chạy ở terminal: hỏi `[y]es once / [a]lways in this session / [N]o`, Enter hoặc Ctrl-D là từ chối.
- **Cài đặt:** Trình duyệt hỏi quyền thông báo một lần (khi bấm bắt đầu hoặc gửi). Khi có thẻ mới mà tab đang ẩn, trình duyệt hiện thông báo **Approval needed**.
- **Giới hạn:** "Luôn cho phép" bị từ chối với thao tác ngoài thư mục phiên: các thao tác đó luôn hỏi. Huy hiệu nhận thẻ mới qua luồng SSE `/api/acp/stream` (một `EventSource` cho mỗi tab, máy chủ gửi khi dữ liệu đổi, kiểm tra 500 ms trên SQLite cục bộ), nên lúc rảnh không có request nào; luồng vẫn mở khi tab ẩn để thông báo vẫn hiện. Khi luồng mất, huy hiệu hỏi `/api/acp` mỗi 30 giây. Danh sách thẻ chờ lấy tối đa 50 thẻ. Tiêu đề và mô tả thẻ được che secret khi ghi.

## Lệnh acc run

Mô tả: `acc run` chạy một prompt qua cùng engine với dashboard, trong tiến trình hiện tại. Thư mục là `--workspace <path>` hoặc thư mục hiện tại, phải nằm trong một git repo (chưa đăng ký thì ACC đăng ký). Lệnh in từng bước, câu trả lời của agent và đường dẫn tới phiên (`/console?session=<id>`). Kết thúc `end_turn` trả mã 0, trường hợp khác 1, thiếu tham số hoặc `experimental.acp` tắt trả 2. Khi có thẻ duyệt: ở terminal thì hỏi ngay; không có terminal mà dashboard đang chạy thì in link để duyệt trên web; không có cả hai thì từ chối.

- **Mở ở đâu:** Không có (phiên hiện ở [Agents](/console) và [Sessions](/sessions)).
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex|hermes> "<prompt>" [--workspace <path>]`.
- **Cài đặt:** `ACC_WEB_URL` đổi địa chỉ dashboard dùng để phát hiện và tạo link (mặc định `http://127.0.0.1:3456`). `experimental.acp` phải bật.
- **Giới hạn:** Một prompt mỗi lần chạy, rồi phiên dừng. Ctrl-C dừng phiên và thoát mã 130.

## Agent được hỗ trợ

Mô tả: Năm agent, mỗi agent chạy qua một lệnh ACP. Kiro: `kiro-cli-chat acp`, nếu không có thì `kiro-cli acp`. Cursor: `cursor-agent acp`. Claude Code và Codex chạy qua adapter npm ghim phiên bản (`@agentclientprotocol/claude-agent-acp@0.114.0`, `@agentclientprotocol/codex-acp@2.12.1`) bằng `npm exec`, nên cần `npm` trên PATH. Lệnh đầu tiên có trên PATH được dùng. Hermes Agent: `hermes acp`, hoặc launcher `hermes-acp` đi kèm; ACC chạy `hermes acp --check` trước và hiện kết quả khi thiếu phần ACP. **New session** chỉ đưa ra các agent có adapter đang bật ở [Settings › AI tools](/settings/ai-tools).

- **Mở ở đâu:** Ô **Agent** của **New session** trong [Agents](/console).
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex|hermes> ...`.
- **Cài đặt:** `ACC_ACP_KIRO`, `ACC_ACP_CURSOR`, `ACC_ACP_CLAUDE`, `ACC_ACP_CODEX`, `ACC_ACP_HERMES` thay lệnh mặc định.
- **Giới hạn:** Claude Code, Codex và Hermes Agent có nhãn `untested`: ACC chưa chạy thử thật với chúng trên máy này, có thể không khởi động được hoặc cần đăng nhập. Adapter npm không nằm trong gói ACC vì kéo theo binary lớn: lần chạy đầu `npm exec` tải về.

## Hermes Agent

Mô tả: Hermes Agent (Nous Research) tự phục vụ ACP. Cài theo [hướng dẫn cài đặt](https://hermes-agent.nousresearch.com/docs/getting-started/installation), rồi chạy `hermes acp --check` (kiểm tra phần phụ thuộc ACP) và `hermes acp --setup` (chọn provider và model; ACC không cấu hình provider và không cài Hermes). Bật adapter `hermes` ở [Settings › AI tools](/settings/ai-tools) thì Hermes Agent hiện trong **New session** và trong `acc run hermes "<prompt>"`. Phiên Hermes đã lưu có thể mở lại từ ACC bằng `session/load`. ACC đổi câu trả lời quyền của nó thành `allow_once` và `deny` của Hermes: không bao giờ chọn `allow_always` hay `allow_session`, nên Hermes không giữ quyền vĩnh viễn. MCP server của ACC được đưa cho Hermes trong `session/new`, và `acc init` cũng có thể ghi nó vào `~/.hermes/config.yaml` (xem [MCP](./mcp.md)).

- **Mở ở đâu:** [Agents](/console), ô **Agent**.
- **CLI / MCP:** `acc run hermes "<prompt>"`, `hermes acp --check`, `hermes acp --setup`.
- **Cài đặt:** `ACC_ACP_HERMES` thay lệnh mặc định. `HERMES_HOME` đổi thư mục home của Hermes.
- **Giới hạn:** Chưa thử thật: ACC chưa chạy với Hermes thật. Hook Hermes báo về ACC là tùy chọn (`acc hooks install --target hermes`, xem [Hook](./hooks.md)), nên mặc định chỉ phiên chạy từ ACC và phiên nhập mới hiện. Hermes chạy lệnh shell không hỏi khi host khác tự trả lời prompt của nó; trong ACC mọi prompt đều qua chính sách của ACC.

## Phạm vi file của agent

Mô tả: Package `@acc/acp` (host ACP) cho agent đọc và ghi file qua ACC, và chặn mọi đường dẫn nằm ngoài thư mục của phiên. ACC khai báo với agent là không cấp terminal qua ACP (`terminal: false`).

- **Mở ở đâu:** Không có.
- **CLI / MCP:** Không có.
- **Cài đặt:** Không có.
- **Giới hạn:** Đường dẫn ngoài thư mục phiên bị từ chối với lỗi tham số. Khi duyệt, việc đọc file mà ACC không thấy đường dẫn bị coi là ngoài thư mục và phải hỏi.

## Chat cạnh spec

Mô tả: Trang luồng của một spec Spec Kit có khung chat dùng chung hành động với trang Agents (bắt đầu, gửi tin, huỷ lượt, duyệt, dừng). Prompt đầu tiên là ngữ cảnh của spec cộng với câu bạn gõ, và ngữ cảnh được hiện ra trước khi gửi để bạn thấy agent được nói gì. Câu hỏi mặc định là `Tell me where this spec stands and what the next step is.`. Agent mặc định là agent đã gán cho flow nếu khởi động được.

- **Mở ở đâu:** Trang spec của một feature, đường dẫn dạng `/library/speckit/specs/<workspace>/<feature>`. Tab **Spec Kit** của repo có link **Flow** tới đó (xem [Workspace và mục lục repo](./workspaces.md)).
- **CLI / MCP:** Không có.
- **Cài đặt:** `experimental.acp` phải bật, nếu không khung hiện hướng dẫn bật (**Settings › Display** hoặc `acc experimental acp on`).
- **Giới hạn:** Chỉ chat được trong phiên do dashboard này chạy.

## Chưa có

- Chạy agent từ bản mockup **Agent console** (chọn agent, mode, rule và skill đính kèm, prompt đã lưu, nút **Run**, `Later phase` trong giao diện): chỉ là bố cục, không có spec. Phần chạy thật nằm ở trang Agents khi bật `experimental.acp`.
- Tạo hồ sơ agent từ giao diện (nút **New agent**, `Coming later`).
