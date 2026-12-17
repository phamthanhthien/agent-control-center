---
title: Hook và ingest
order: 5
icon: zap
summary: Cách ACC cài hook vào từng công cụ AI, nhận event, nạp vào database và dọn dữ liệu cũ.
---

# Hook và ingest

Hook là lệnh mà công cụ AI tự chạy ở những thời điểm nhất định trong một phiên. ACC cài hook vào file cấu hình của từng công cụ. Mỗi lần chạy, hook ghi một dòng vào thư mục spool trên máy, rồi bước ingest nạp spool vào `~/.acc/acc.db`. Các trang [Sessions](/sessions) và [Threads](/threads) đọc từ database đó. Adapter `AGENTS.md` không có hook.

## Cài và gỡ hook

Mô tả: `acc hooks install` ghi hook vào file cấu hình của từng công cụ cho repo đã đăng ký, copy script hook (`acc-hook.mjs`) vào `~/.acc/bin/` và bật telemetry. Mặc định cài cho `cursor` và `kiro`. `claude-code`, `codex` và `hermes` chỉ cài khi bạn chọn bằng `--target`. ACC chỉ thêm mục của mình vào file có sẵn và nhớ nội dung gốc, nên `acc hooks uninstall` gỡ đúng phần đã thêm: file do ACC tạo mà không còn gì khác thì bị xoá, file có sẵn được trả về nội dung ban đầu khi chỉ ACC đã thay đổi nó.

- **Mở ở đâu:** [Sessions](/sessions) hiện nút **Install hooks** khi chưa cài hook nào (kèm link tới [Hooks](/library/hooks)).
- **CLI / MCP:** `acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--kiro-agent name] [--dry-run]`, `acc hooks uninstall [ws...|--all] [--target t]`. Sau khi nâng cấp gói ACC, chạy lại `acc hooks install`.
- **Cài đặt:** `--target` nhận `cursor`, `kiro`, `claude-code`, `codex` và `hermes` (cấp user, xem bên dưới). Với repo `delivery: local`, file hook ở repo được thêm vào `.git/info/exclude`. Trạng thái cài lưu ở `~/.acc/hooks-state.json`.
- **Giới hạn:** Nếu file hook trong repo đã được git theo dõi, ACC không sửa mà cài ở cấp user và in ghi chú. Khi hook của ACC có ở cả file user và file repo của cùng công cụ, hook chạy hai lần nhưng ACC chỉ ghi một lần. `--dry-run` không ghi gì. Gỡ hook không xoá phiên đã ghi.

## Trạng thái hook

Mô tả: `acc hooks status` cho từng repo và công cụ biết hook đã cài chưa, ở cấp nào, có bao nhiêu mục trên số mong đợi, event gần nhất, p95 thời gian chạy, vấn đề và việc cần làm. Kiro IDE và Kiro CLI đọc hai file khác nhau nên được báo riêng. Trên web, bảng **Hook health** ở trang Sessions cho cùng thông tin, và tab **AI tools** của repo hiện `Reporting`, `Silent` hoặc `Not installed`.

- **Mở ở đâu:** [Sessions](/sessions) (bảng **Hook health**), [Overview](/) (mục **Hooks silent** trong **Needs you**), tab **AI tools** của từng repo ([Workspaces](/workspaces)).
- **CLI / MCP:** `acc hooks status [--json]`. `acc doctor` kiểm tra thêm hook script cũ hơn bản trong gói.
- **Cài đặt:** Không có.
- **Giới hạn:** Hook `Hooks working` chỉ khi đã có ít nhất một event. Đã cài mà chưa có event thì báo `installed, no events yet`.

## Cursor IDE

Mô tả: ACC ghi `.cursor/hooks.json` (repo) hoặc `~/.cursor/hooks.json` (cấp user), dạng `version: 1`, các mục của ACC nằm sau mục của bạn. Event ACC đăng ký: `sessionStart`, `sessionEnd`, `postToolUse`, `postToolUseFailure`, `afterMCPExecution`, `afterFileEdit`, `subagentStop`, `preCompact`, `stop`, `beforeSubmitPrompt`, `afterAgentResponse`, `afterAgentThought`, `afterShellExecution`. Nhờ đó ACC ghi vòng đời phiên, tool call, lệnh MCP, sửa file, lệnh shell, và (khi công tắc content bật) prompt, câu trả lời và suy nghĩ của agent. ACC nhận ra bề mặt `ide` qua biến môi trường của trình soạn thảo.

- **Mở ở đâu:** Hook health ở [Sessions](/sessions). Trang chi tiết phiên hiện bề mặt `ide` cạnh tên công cụ.
- **CLI / MCP:** `acc hooks install --target cursor`, `acc sessions import --from cursor` (nhập lịch sử chat của Cursor IDE).
- **Cài đặt:** Cursor cần workspace được tin cậy (`workspace-trust`). Handoff: hook `beforeSubmitPrompt` đưa bản bàn giao vào lượt đầu của mỗi conversation khi `inject` bật (xem [Handoff](./handoff.md)).
- **Giới hạn:** Không đăng ký hook quyền nào ngoài `beforeSubmitPrompt`. Hook này luôn thoát với mã 0 và in `{"continue":true}`, nên không chặn được prompt. Không có event dung lượng token hay chi phí.

## Cursor CLI

Mô tả: `cursor-agent` đọc cùng file `.cursor/hooks.json` như IDE, nên cùng bộ event. Hook ghi nhận công cụ là `cursor` với bề mặt `cli` khi tiến trình có biến `CURSOR_CLI` hoặc `CURSOR_AGENT_CLI` và không chạy trong trình soạn thảo. Trong phiên mới, `sessionStart` trả `{"additional_context": "..."}` để đưa bàn giao vào ngữ cảnh.

- **Mở ở đâu:** Hook health ở [Sessions](/sessions). Trang chi tiết phiên hiện bề mặt `cli` cạnh tên công cụ.
- **CLI / MCP:** `acc hooks install --target cursor`, `acc sessions import --from cursor-cli`.
- **Cài đặt:** Giống Cursor IDE.
- **Giới hạn:** Nếu không nhận ra IDE hay CLI, bề mặt là `unknown`. Hook `sessionStart` của CLI không giữ chỗ `inject-seen`, để IDE vẫn tự inject ở `beforeSubmitPrompt`.

## Kiro IDE

Mô tả: ACC ghi `.kiro/hooks/acc-telemetry.json` (ghi nhận) và `.kiro/hooks/acc-resync.json` (sync lại khi phiên bắt đầu). Trigger đăng ký: `SessionStart`, `UserPromptSubmit`, `Stop`, `PostToolUse`, `PostFileCreate`, `PostFileSave`, `PostFileDelete`, `PostTaskExec`, `PreCompact`, `SessionEnd`. Có cả sự kiện hoàn thành task của Spec Kit (`PostTaskExec`). Hook `UserPromptSubmit` không in gì ra stdout, vì stdout của trigger này đi vào ngữ cảnh của agent.

- **Mở ở đâu:** Hook health ở [Sessions](/sessions), nhãn `IDE`.
- **CLI / MCP:** `acc hooks install --target kiro`, `acc sessions import --from kiro-ide`.
- **Cài đặt:** Hook chỉ chạy trong workspace mà Kiro đã tin cậy.
- **Giới hạn:** Không đăng ký `PreToolUse`, `PreTaskExec` (chúng chặn được thao tác; bộ chặn vòng lặp dùng kiro-cli thay thế) và `SubagentStop` (IDE không nhận tên trigger này). Trang chi tiết phiên báo rằng phiên Kiro IDE không gửi event tool, nên chủ yếu có event file.

## Kiro CLI

Mô tả: kiro-cli 2.x giữ hook trong file cấu hình của một agent. ACC chỉ ghi vào agent bạn chọn, tên mặc định `acc`, tại `~/.kiro/agents/<tên>.json`. Bốn hook được đăng ký: `agentSpawn`, `userPromptSubmit`, `postToolUse`, `stop`. `agentSpawn` được dùng để đưa bản bàn giao và memory vào phiên mới.

- **Mở ở đâu:** Hook health ở [Sessions](/sessions), nhãn `CLI`.
- **CLI / MCP:** `acc hooks install --target kiro --kiro-agent <tên>`, `acc sessions import --from kiro`.
- **Cài đặt:** Tên agent được nhớ trong `~/.acc/machine.yaml` (`kiroCliAgent`). Chưa đặt thì không ghi hook cho kiro-cli.
- **Giới hạn:** Tên agent phải là tên thường (chữ, số, `.`, `_`, `-`, tối đa 61 ký tự) và không được bắt đầu bằng `kirocrew-`: các agent đó thuộc Kiro Crew và ACC không bao giờ chạm vào. Kiro CLI ghi ít event hơn các công cụ khác (không có event file riêng, không có kết thúc phiên).

## Claude Code

Mô tả: ACC ghi hook vào `.claude/settings.local.json` (mặc định, không vào git), `.claude/settings.json` (khi repo `delivery: commit` hoặc `--scope user`). Event: `SessionStart`, `SessionEnd`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `UserPromptSubmit`, `Stop`, `StopFailure`, `PreCompact`, `InstructionsLoaded`, `PostModelSwitch`. Nhiều event chạy bất đồng bộ nên Claude không đợi hook. Hook chạy theo dạng exec (`command` và `args`), không qua shell.

- **Mở ở đâu:** Hook health ở [Sessions](/sessions).
- **CLI / MCP:** `acc hooks install --target claude-code`.
- **Cài đặt:** Mặc định tắt: phải truyền `--target claude-code`.
- **Giới hạn:** Không có lệnh nhập lịch sử chat của Claude Code. Hook không in bản bàn giao vào phiên, nên bàn giao đến Claude Code chỉ qua MCP `resume_context`.

## Codex

Mô tả: ACC ghi `.codex/hooks.json` cùng cấu trúc ba cấp như Claude, `command` là chuỗi. Event: `SessionStart`, `SessionEnd`, `PostToolUse`, `SubagentStart`, `SubagentStop`, `UserPromptSubmit`, `Stop`, `PreCompact`. Hook `Stop` in `{}`.

- **Mở ở đâu:** Hook health ở [Sessions](/sessions).
- **CLI / MCP:** `acc hooks install --target codex`.
- **Cài đặt:** Mặc định tắt: phải truyền `--target codex`.
- **Giới hạn:** Codex cần bạn tin cậy hook một lần: chạy `/hooks` trong Codex và tin cậy project (tin cậy tính theo hash, đổi script thì phải tin cậy lại). Không đăng ký `PostModelRequest` (token) và các event quyền. Không có lệnh nhập lịch sử chat, và hook không in bản bàn giao.

## Stuck loop breaker

Mô tả: Hook duy nhất của ACC có thể chặn một lần gọi tool. Khi agent gọi cùng một tool với cùng đầu vào và nhận cùng một lỗi 3 lần liên tiếp trong một phiên, ACC từ chối lần thứ 4 giống hệt và bảo agent đổi cách làm. `acc hooks install` thêm hook `PreToolUse` cho Claude Code (tool shell, sửa file, ghi file, web fetch và MCP), Codex (chỉ `Bash`) và kiro-cli (`preToolUse`, mã thoát 2 là chặn). Hook đọc các lần lỗi mà hook telemetry ghi lại, nên được cài cùng chúng. Hook luôn cho qua khi có sự cố: lỗi bất kỳ, file trạng thái thiếu hoặc hỏng, đĩa chậm hay quá thời gian (250 ms) đều cho gọi tiếp. ACC chỉ giữ hash, tên tool, số đếm và thời gian trong `<ACC_HOME>/guard/loop/`, không giữ lệnh, đầu vào hay nội dung lỗi, và thông báo chặn không lặp lại chúng. Chuỗi lỗi được xóa khi cùng lệnh đó chạy thành công, khi một lần sửa file thành công, khi bạn nhắn tin tiếp, khi lệnh hoặc lỗi khác đi, hoặc sau 15 phút.

- **Mở ở đâu:** Các mục hook hiện trong `acc hooks status`. Cài đặt xem bằng `acc guard status`.
- **CLI / MCP:** `acc hooks install --no-loop-guard`, `acc guard status`, `acc guard loop on|off`, `acc guard reset`
- **Cài đặt:** `<ACC_HOME>/guard.json` (`loop.enabled`, `loop.threshold`, `loop.ttlMinutes`, `loop.disabledRoots`). `ACC_LOOP_GUARD=off` và `ACC_LOOP_GUARD_THRESHOLD=<n>` ghi đè cho một lần chạy. `guard.json` không đọc được thì guard tắt.
- **Giới hạn:** Không áp dụng cho Kiro IDE và Hermes: IDE chặn khi mã thoát khác 0 bất kỳ, nên đường dẫn node cũ sẽ chặn mọi lần gọi, còn Hermes chưa được kiểm chứng. Cursor chưa được đăng ký vì chưa rõ câu trả lời `allow` có bỏ qua bước duyệt của Cursor hay không. Khi guard bật, Claude Code chạy hook lỗi ở chế độ đồng bộ. Hai lần lỗi giống hệt trong 2 giây chỉ tính một (hook có thể được đăng ký hai lần). Claude Code và Codex sẽ hỏi bạn tin tưởng lại hook khi hook đổi. Các phiên bản ACC trước không đăng ký hook nào có thể chặn.

## Hermes Agent

Mô tả: Tùy chọn (opt-in) và **chưa thử với Hermes thật**. Hermes chạy shell hook từ khối `hooks:` của `<thư mục Hermes>/config.yaml` (`HERMES_HOME`, nếu không thì `~/.hermes`; `%LOCALAPPDATA%\hermes` trên Windows): mỗi sự kiện nó chạy lệnh, ghi một object JSON vào stdin (`hook_event_name`, `tool_name`, `tool_input`, `session_id`, `cwd`, `profile`, `extra`) và bỏ qua stdout rỗng. `acc hooks install --target hermes` thêm bảy hook quan sát trong một khối có đánh dấu (`# >>> acc-hermes-hooks` … `# <<< acc-hermes-hooks`): `on_session_start` (bắt đầu phiên), `pre_llm_call` (bắt đầu lượt), `post_tool_call` (gọi tool, shell, file và MCP), `post_llm_call` (kết thúc lượt), `subagent_stop`, `post_compaction` và `on_session_finalize` (kết thúc phiên). Mỗi hook chạy `node ~/.acc/bin/acc-hook.mjs hermes <sự kiện>` với timeout 5 giây. ACC không dùng hook `pre_tool_call`, không đặt `fail_closed` và không in gì ra stdout, nên hook không thể chặn tool hay đổi một lượt. Prompt và câu trả lời chỉ được giữ khi công tắc nội dung của workspace bật, như với các công cụ khác. Hook này không bao giờ được cài bởi `acc hooks install --all`, `acc init`, onboarding hay việc bật adapter `hermes`: chỉ khi bạn gọi đúng tên.

- **Mở ở đâu:** Bảng **Hook health** trong [Sessions](/sessions) có một dòng Hermes (chỉ khi adapter `hermes` đang bật), ghi "untested with real Hermes".
- **CLI / MCP:** `acc hooks install --target hermes [--hermes-home <thư mục>] [--dry-run]`, `acc hooks uninstall --target hermes`, `acc hooks status` (một dòng `hermes:`, hiện khi Hermes đã cài hoặc hook đã được cài). Phiên chạy ngoài ACC vẫn vào bằng `acc sessions import --from hermes`.
- **Cài đặt:** Thư mục Hermes là `HERMES_HOME`, nếu không thì mặc định của hệ điều hành, hoặc thư mục bạn đưa vào `--hermes-home` (mỗi profile có `config.yaml` riêng). Trước khi sửa `config.yaml`, ACC chép nó sang `config.yaml.acc-backup-<ngày>-<giờ>` cạnh file và giữ nguyên quyền truy cập. Trạng thái cài là `~/.acc/hermes-hooks.json`. Nguồn: https://hermes-agent.nousresearch.com/docs/user-guide/features/hooks và mã nguồn Hermes (`agent/shell_hooks.py`, `hermes_cli/plugins.py`).
- **Giới hạn:** **Hermes hỏi bạn duyệt từng hook ở lần chạy đầu tiên** (bảy hook, bảy lần duyệt). `hermes hooks list` cho biết hook nào đã duyệt, `hermes chat` sẽ hỏi; gateway, cron và `hermes acp` không bao giờ hỏi, nên hãy duyệt một lần trong `hermes chat` hoặc khởi động Hermes với `--accept-hooks` hay `HERMES_ACCEPT_HOOKS=1`. ACC không bao giờ ghi allowlist của Hermes. Hermes đợi từng hook, nên mỗi sự kiện tốn một lần khởi động Node ngắn (p95 dưới 50 ms trên macOS và Linux, dưới 80 ms trên Windows). ACC không ghi gì khi `config.yaml` chưa có (hãy chạy `hermes setup`), không parse được, không phải mapping, `hooks:` không phải khối thường, hoặc `hooks:` đã có một trong bảy sự kiện: nó in `manual` cùng đoạn YAML chính xác để bạn dán tay, và không sửa file nào. Khối `hooks:` của bạn với sự kiện khác (ví dụ `pre_tool_call`, `outbound`) được giữ nguyên. `acc hooks uninstall --target hermes` chỉ gỡ khối có đánh dấu; `acc hooks uninstall --all` để nguyên và báo lại. Phiên Hermes đổi id sau khi nén ngữ cảnh sẽ hiện thành phiên mới trong ACC. Tên trường lấy từ tài liệu và mã nguồn Hermes, không phải payload thu thật.

## Script hook và spool

Mô tả: Mọi hook chạy cùng một script `<ACC_HOME>/bin/acc-hook.mjs` với tham số `<target> <native>`. Script đọc payload từ stdin (tối đa 1 MiB), chuẩn hoá thành event, che secret và nối một dòng vào `<ACC_HOME>/spool/<yyyymmdd>-<target>.ndjson`. Nội dung phiên (prompt, câu trả lời, diff) đi vào `content-spool` riêng và chỉ khi công tắc content của repo bật. Script không mở SQLite, không chạy git và không bao giờ làm hỏng công cụ gọi nó.

- **Mở ở đâu:** Không có.
- **CLI / MCP:** `acc hook <target> <native>` chạy cùng logic qua CLI đầy đủ để thử payload bằng tay (đọc stdin, in đúng stdout mà công cụ mong đợi).
- **Cài đặt:** `acc telemetry on|off` (tạo hoặc xoá `<ACC_HOME>/telemetry.on`; khi tắt, hook không ghi gì). `telemetry.shell` trong `machine.yaml`: `off`, `program`, `program+sub` (mặc định `program+sub`). Trang [Privacy](/settings/privacy) có công tắc **Telemetry** ghi cùng file cờ này.
- **Giới hạn:** Hook tự dừng sau 300 ms. Mỗi dòng spool tối đa 3900 ký tự. Spool quá lớn thì file cũ nhất bị xoá và ingest báo `spool overflow`. Không bao giờ lưu file `.env`, `~/.ssh`, `~/.aws`, token hay chi phí.

## Probe

Mô tả: Chế độ probe ghi thêm tên các khoá trong payload của hook (không bao giờ ghi giá trị) để biết công cụ gửi những gì. Tắt probe thì ACC nạp dữ liệu và in các khoá đã thấy theo từng event.

- **Mở ở đâu:** Không có.
- **CLI / MCP:** `acc hooks probe on|off`, `acc hooks probe` (xem trạng thái).
- **Cài đặt:** Không có.
- **Giới hạn:** Tự hết hạn sau 24 giờ.

## Ingest

Mô tả: Ingest đọc spool, tạo hoặc cập nhật phiên, event, file đã sửa, lệnh MCP và drift trong `acc.db`, rồi nạp nội dung phiên, ghi nhật ký memory đã nạp và tính lại bản bàn giao. Mỗi ngày một lần nó cũng dọn dữ liệu quá hạn. Ingest chạy khi bạn gọi `acc sessions ingest`, khi hook khởi động `acc handoff tick` sau một lượt hay lúc phiên bắt đầu hoặc kết thúc, và khi ingest agent chạy (xem mục sau).

- **Mở ở đâu:** Không có.
- **CLI / MCP:** `acc sessions ingest`.
- **Cài đặt:** `telemetry.retention.days` trong `machine.yaml` (mặc định 180).
- **Giới hạn:** Chỉ một tick chạy tại một thời điểm. Khoá `tick.run` quá 120 giây bị coi là đã chết.

## Dọn dữ liệu cũ

Mô tả: `acc sessions prune` xoá phiên, event, file, lệnh MCP và drift của agent cũ hơn thời hạn cùng nội dung quá hạn. Ingest tự gọi bản dọn theo hạn một lần mỗi ngày. Workspace đã xoá hơn 30 ngày cũng rời thùng rác lúc ingest.

- **Mở ở đâu:** Không có.
- **CLI / MCP:** `acc sessions prune`, `acc sessions prune --all --yes`, `acc content purge [--workspace <id>] [--before <date>] [--yes]`.
- **Cài đặt:** `telemetry.retention.days` (mặc định 180 ngày cho metadata). Nội dung phiên giữ 30 ngày, cố định trong code.
- **Giới hạn:** `--all` xoá toàn bộ phiên, event, lệnh MCP và nội dung, và bắt buộc `--yes`. Xoá theo lô 5000 dòng để không khoá database lâu.

## Nhập lịch sử chat

Mô tả: `acc sessions import` đọc lịch sử chat mà agent tự giữ và tạo phiên đánh dấu `imported`, để phiên cũ (trước khi cài hook) cũng có trong ACC. Chỉ đọc: file SQLite được copy trước. Chạy lần hai không thêm gì. Nguồn: Cursor IDE, Cursor CLI, Kiro CLI, Kiro IDE.

- **Mở ở đâu:** Phiên nhập hiện nhãn **Imported** ở [Sessions](/sessions).
- **CLI / MCP:** `acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since <date|30d>] [--dry-run] [--json] [--extract [--no-llm] [--llm-cap kiro=10,cursor=5]]`.
- **Cài đặt:** `--since` nhận `30m`, `12h`, `7d`, `2w` hoặc ngày ISO.
- **Giới hạn:** Nguồn gồm Claude Code, Codex và Hermes Agent (`state.db`, chỉ đọc, một chuỗi nén là một phiên). Với phiên nhập, hạn 180 ngày tính từ lúc nhập.

## Ingest agent trên macOS

Mô tả: Trên macOS, ACC cài một LaunchAgent `com.acc.ingest` (file `~/Library/LaunchAgents/com.acc.ingest.plist`) chạy `acc handoff tick` ở nền, để dữ liệu spool được nạp dù không có hook nào kích hoạt. Nó chạy mỗi 60 giây, khi thư mục spool hoặc `content-spool` đổi (cách nhau ít nhất 20 giây) và khi đăng nhập. Nhật ký ở `~/.acc/ingest-agent.log`. `acc sync` và `acc hooks install` tự cài agent này cho thư mục home thật.

- **Mở ở đâu:** Không có.
- **CLI / MCP:** `acc handoff agent on|off|status`.
- **Cài đặt:** `acc handoff agent off` tạo file `~/.acc/ingest-agent.off` để ACC không cài lại.
- **Giới hạn:** Chỉ macOS. Hệ khác báo `ingest agent is only available on macOS`: ingest vẫn chạy qua hook sau mỗi lượt. ACC không cài agent khi `ACC_HOME` không phải `~/.acc`.

## Hook trong thư viện

Mô tả: Trang **Hooks** của Library liệt kê hook trong `registry/hooks/` (hiện có hook `sessionStart` chạy `acc sync --quiet`, dùng để sync lại và khôi phục file khoá khi phiên bắt đầu), event chuẩn và event gốc của từng adapter, trạng thái `Synced` hoặc số drift. Cột bên phải liệt kê file hook từng adapter nhận và số hook.

- **Mở ở đâu:** [Hooks](/library/hooks), menu **Library** → **Hooks**.
- **CLI / MCP:** `acc sync [repo]` ghi hook re-sync, `acc hooks status`.
- **Cài đặt:** `registry/hooks/*.json`.
- **Giới hạn:** Các công tắc **Enabled**, nút **Preview sync** và **Add server** trên trang chưa ghi gì vào registry. Hook telemetry (spool) không hiện trong bảng này, chúng do `acc hooks install` ghi.

## Chưa có

- Ingest agent chạy nền cho Windows và Linux: thiết kế muốn ingest tự chạy không phụ thuộc dashboard, nhưng code chỉ có LaunchAgent cho macOS.
