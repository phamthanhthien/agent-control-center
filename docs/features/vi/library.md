---
title: Thư viện
order: 9
icon: book
summary: Nội dung ACC phát cho mọi agent (rule, skill, prompt, agent, công cụ, MCP, hook), công tắc bật tắt, sơ đồ kiến trúc và phiên bản của bộ rule.
---

# Thư viện

Thư viện là nơi xem và điều khiển những gì ACC ghi vào repo: rule, skill, prompt, agent, công cụ của tool hub, cấu hình MCP và hook. Nguồn nằm trong `registry/` (đi cùng bản cài ACC), riêng rule của từng repo nằm trong `~/.acc`. Hầu hết trang chỉ để xem. Chỗ duy nhất đổi trạng thái là công tắc của rule và skill, nút build của trang Architecture và các trang Spec Kit.

## Rules

Mô tả: trang liệt kê mọi rule trong `registry/rules/` và các rule riêng của repo. Rule chia thành nhóm: **ACC** (bị khóa, mọi repo đều nhận), **Shared** (mặc định bật cho mọi repo), nhóm theo tên cho rule mặc định tắt (repo tự bật khi cần) và **Repo rules** (rule riêng của một repo). Mỗi dòng có công tắc, kiểu áp dụng (`always`, `glob`, `auto`, `manual`), danh sách repo đang bật và nhãn `changed` hay số lần ghi đè. Bấm một dòng để mở ngăn bên phải: giá trị mặc định, lựa chọn toàn cục, trạng thái từng repo, đường dẫn file, nút mở trang đầy đủ và nút copy đường dẫn. Trang đầy đủ của một rule có các phần: frontmatter, nội dung, file mỗi adapter sẽ ghi, repo đang nhận, kết quả lint và lịch sử bản phát hành.

- **Mở ở đâu:** [Library › Rules](/library/rules) (menu Library, nhóm Content). Trang chi tiết là `/library/rules/<id>`.
- **CLI / MCP:** `acc rule list [--workspace <id>]`, `acc lint`. MCP: `get_rules` và resource `acc://rules/<id>`.
- **Cài đặt:** frontmatter của rule: `id`, `title`, `description`, `activation` (`always|glob|auto|manual`), `globs`, `tags`, `scope` (`workspace|user`), `critical`, `locked`, `enabled`, `targets.include/exclude`, `priority`, `owner`, `since`. Rule `auto` bắt buộc có `description`, rule `glob` bắt buộc có `globs`. `id` phải là kebab-case thường.
- **Giới hạn:** nút **New rule** đang tắt (nhãn `later`), hãy dùng `acc rule new <id>`. Ngăn bên phải và bộ lọc (`All`, `On`, `Off`, `Overridden`) chỉ lọc trong trình duyệt, cũng như bộ lọc phạm vi (`Tất cả`, `Global`, `Project này` kèm chọn workspace; project là rule riêng của repo và skill Spec Kit). Rule hoặc skill global bị bỏ khỏi repo ở [chế độ chỉ dùng project](./workspaces.md#chế-độ-chỉ-dùng-project) trừ khi repo giữ lại. Trang đầy đủ chỉ xem, không sửa rule.

## Công tắc bật, tắt, kế thừa

Mô tả: mỗi rule và skill có công tắc toàn cục và công tắc riêng cho từng repo, mỗi công tắc có ba giá trị `on`, `off`, `inherit`. Thứ tự quyết định: rule bị khóa luôn bật, rồi đến lựa chọn của repo, rồi lựa chọn toàn cục, cuối cùng là mặc định trong frontmatter (`enabled`, mặc định `true`). Đặt lại về mặc định nghĩa là `inherit` và xóa dòng đã lưu. Công tắc không ghi file ngay: thay đổi được gom lại, thanh **Apply & sync** hiện số thay đổi chờ, lệnh CLI tương đương và hai nút **Discard**, **Apply & sync**. Bấm áp dụng thì ghi vào `acc.db` rồi sync.

- **Mở ở đâu:** [Library › Rules](/library/rules) và [Library › Skills](/library/skills) cho công tắc toàn cục. Công tắc theo repo nằm trong ngăn bên phải của từng dòng, và trong tab Rules, Skills của trang một [Workspaces](/workspaces).
- **CLI / MCP:** `acc rule on|off|inherit <id> [--workspace <id>]`, `acc skill on|off|inherit <id> [--workspace <id>]`, `acc rule list`, `acc skill list`. MCP: `get_rules`, `get_skill`, `search`, `list_prompts` và `get_prompt` chỉ trả những mục đang bật cho repo của phiên.
- **Cài đặt:** `enabled` trong frontmatter là mặc định. Không có `--workspace` thì lệnh đổi công tắc toàn cục. Lệnh CLI in `run acc sync <repo> to apply` vì CLI không sync giúp.
- **Giới hạn:** `acc lint` và `acc doctor` báo công tắc mồ côi (mục không còn tồn tại hoặc workspace lạ) và cách xóa bằng `inherit`. Công tắc của rule riêng repo chỉ có hiệu lực ở repo đó. Skill của Spec Kit chỉ ẩn khỏi MCP và bản sao do ACC ghi, file của Spec Kit không bị động tới.

## Rule bị khóa

Mô tả: rule có `locked: true` luôn bật ở mọi repo và không có công tắc, chỉ có biểu tượng khóa. Dùng cho rule ACC buộc phải có, ví dụ `session-handoff`. Skill không có khóa.

- **Mở ở đâu:** nhóm **ACC** trong [Library › Rules](/library/rules).
- **CLI / MCP:** `acc rule on|off <id>` trên rule khóa bị từ chối với thông báo `is locked and always on`. Chỉ `inherit` được dùng để xóa dòng cũ.
- **Cài đặt:** `locked: true` trong frontmatter của rule.
- **Giới hạn:** nếu `acc.db` đã có công tắc `off` cho rule khóa, `acc lint` báo lỗi và gợi ý `acc rule inherit <id>`.

## Rule riêng của repo

Mô tả: rule chỉ áp dụng cho một repo (quy ước thư mục, lệnh test, kiến trúc) nằm ở `<ACC_HOME>/project/<workspace-id>/*.md`, mặc định `~/.acc/project/<id>/`, cạnh `acc.db` và `machine.yaml`. Chúng không vào registry được commit hay đóng gói. Quy trình: `acc rules scan` quét sự thật của repo, một agent soạn rule từ bản brief, rule nháp có `enabled: false` cho đến khi repo bật. Rule này chỉ bật được ở repo của nó, công tắc toàn cục không tác động.

- **Mở ở đâu:** nhóm **Repo rules** trong [Library › Rules](/library/rules), công tắc là công tắc của chính repo đó.
- **CLI / MCP:** `acc rules scan <workspace> [--json]` ghi `facts.json` vào `<ACC_HOME>/project/<workspace>/`. `acc rules brief <workspace>` in cùng bản brief với MCP `generate_repo_rules` (sự thật, tiêu đề constitution, rule hiện có, mẫu rule, hướng dẫn viết). `acc rules migrate` chép thư mục cũ `registry/project/` sang `<ACC_HOME>/project/`, giữ nguyên bản gốc và không ghi đè file đã có.
- **Cài đặt:** `ACC_HOME` đổi thư mục gốc. Với một bản phát hành, `acc` vẫn đọc thư mục cũ `registry/project/` của registry đang dùng.
- **Giới hạn:** workspace phải đã chạy `acc sync` trên máy này, nếu không lệnh báo `Run acc sync in that repo first`. Bản brief chỉ gợi ý, ACC chỉ kiểm tra rule bằng `acc lint`, agent mới là bên viết file. Brief yêu cầu mỗi nháp mới đặt `enabled: false` và không chứa bí mật.

## Skills

Mô tả: trang liệt kê skill của ACC (`registry/skills/<tên>/SKILL.md`) và một nhóm riêng cho skill Spec Kit mà Spec Kit cài trong từng repo. Dùng cùng bộ công tắc như rule. Nhóm Spec Kit có bộ lọc nguồn (`core` hoặc tên extension), cột repo và phiên bản Spec Kit, ngăn bên phải cho biết từng tool nhận skill bằng cách nào. Trang chi tiết có frontmatter, hướng dẫn, danh sách file trong thư mục skill, cách mỗi adapter nhận skill và số lần agent gọi skill qua MCP (đọc từ `mcp_calls`, chỉ metadata).

- **Mở ở đâu:** [Library › Skills](/library/skills). Chi tiết ở `/library/skills/<id>`.
- **CLI / MCP:** `acc skill new <id>`, `acc skill on|off|inherit <id> [--workspace <id>]`, `acc skill list`. MCP: `get_skill`, `get_prompt`, `list_prompts`, resource `acc://skills/<tên>`.
- **Cài đặt:** frontmatter: `name`, `description`, `tags`, `scope`, `invocation` (`auto|manual`, mặc định `auto`), `enabled`, `targets`. Key lạ bị từ chối (schema `strict`). Chế độ `defaults.contentMode` (`files`, `hybrid`, `mcp-only`) trong `acc.config.yaml` quyết định skill có ghi ra file hay chỉ qua MCP.
- **Giới hạn:** không có nút tạo skill trên giao diện. Skill Spec Kit chỉ hiện khi repo có `.specify/` và đã chạy `acc sync` hoặc `acc speckit status`. Muốn đổi nội dung skill Spec Kit phải dùng `specify` và preset.

## Prompts

Mô tả: prompt là file `registry/prompts/<id>.md` (frontmatter `id`, `title`, `description`). Trang có danh sách bên trái với ô tìm, bên phải là phần xem trước nội dung, bảng tham số (lấy từ chỗ `{{tên}}` trong nội dung, kiểu `string`, tùy chọn) và bảng lệnh gọi qua MCP prompt cho Cursor (`/acc/<id>`), Kiro (`@acc <id>`), Claude Code (`/mcp__acc__<id>`). Codex không có MCP prompt nên dùng tool `get_prompt`. Tên lệnh chỉ là ví dụ, mỗi agent tự quyết định cách hiện.

- **Mở ở đâu:** [Library › Prompts](/library/prompts). Nút **Run in console** mở [Console](/console).
- **CLI / MCP:** không có lệnh CLI. MCP: `list_prompts`, `get_prompt`, prompt MCP cùng tên với `id`.
- **Cài đặt:** không có. Công tắc của adapter ở [Settings › AI tools](/settings/ai-tools) chỉ đổi nhãn `Available` hay `Adapter off`.
- **Giới hạn:** nút **Edit prompt** và **New prompt** chưa dùng được (nhãn `Coming later`). Cột `0 runs` là chữ cố định, chưa đếm. Prompt không có công tắc bật tắt, `get_prompt` trả cả prompt lẫn skill.

## Agents

Mô tả: trang liệt kê hồ sơ subagent trong `registry/agents/<tên>.md` (frontmatter `name`, `description`, `tools`, `model`). Chọn một dòng để xem mô tả, danh sách tool, gợi ý model, nội dung prompt. Cuối trang có bảng mức hỗ trợ subagent theo từng adapter.

- **Mở ở đâu:** [Library › Agents](/library/agents). Nút **Manage adapters** mở [Settings › AI tools](/settings/ai-tools).
- **CLI / MCP:** `acc agent new <id>`. Không có tool MCP riêng.
- **Cài đặt:** bật hoặc tắt adapter bằng `acc target list|enable <id>|disable <id>` hoặc trang AI tools.
- **Giới hạn:** hiện chưa adapter nào ghi hồ sơ agent ra file. Ô **Rendered files** luôn ghi `No adapter writes agent profiles yet`. Bảng hỗ trợ theo adapter là bảng mô tả cố định trong giao diện. `model` chỉ là gợi ý. Nút **New agent** chưa dùng được.

## Tools

Mô tả: tool hub là lớp công cụ bên thứ ba mà ACC có thể cài vào repo, mô tả ở `registry/tools/<id>.yaml`. Có bốn công cụ: **CodeGraph** (mặc định bật, đồ thị mã cục bộ qua MCP, cài bằng npm, bản ghim `1.1.0`), **Archify** (mặc định bật, skill vẽ sơ đồ, bản `3.3.4` đi kèm trong repo ACC), **Spec Kit** (mặc định tắt, CLI `specify`, cần `uv`, bản ghim `1.4.6`) và **Figma MCP** (mặc định tắt, server do Figma host, ACC không lưu token). Trang hiện bản ghim, bản đã cài trên máy, mặc định, cách cài, MCP (qua gateway hay ghi vào file MCP của từng agent) và workspace nào đang bật hay tắt. Tắt công cụ ở một repo thì xóa mục MCP, skill và link do ACC ghi. Dữ liệu `.acc/codegraph` chỉ bị xóa khi chọn xóa dữ liệu.

- **Mở ở đâu:** [Library › Tools](/library/tools) (nhóm Wiring). Công tắc theo workspace nằm ở hộp thoại **Add workspace** và tab Tools của một [Workspace](/workspaces).
- **CLI / MCP:** `acc tools list [--workspace <id>]`, `acc tools install <id>`, `acc tools enable <id...> [--workspace <id>]`, `acc tools disable <id...> [--workspace <id>] [--delete-data] [--yes]`, `acc sync [repo] --tools codegraph,archify`, `acc sync [repo] --skip-tools`. MCP: `acc_search_tool`, `acc_call_tool` cho tool đánh dấu `gateway: true`.
- **Cài đặt:** trường trong `registry/tools/<id>.yaml`: `version`, `default`, `kinds` (`cli|mcp|skill`), `prereqs` (`node|uv`), `install.method` (`npm|uv|vendored|none`), `privacy.env`, `mcp.command/args/url/gateway`, `data`, `setup`, `cleanup`. Công cụ cài vào `<ACC_HOME>/tools/<id>/` cùng `state.json`. Telemetry của từng công cụ tắt qua biến môi trường trong `privacy.env`.
- **Giới hạn:** trang chỉ xem. Spec Kit cần `uv` do bạn tự cài, ACC không chạy script cài đặt. Với `acc tools disable --delete-data`, không có terminal thì câu hỏi xác nhận trả lời là không, trừ khi thêm `--yes`. `acc doctor` báo bản thiếu hoặc khác bản ghim.

### Gateway

Tool có `gateway: true` (hiện là Figma MCP) không bị ghi vào file MCP của từng agent. Server MCP của ACC tới nó qua `acc_search_tool` và `acc_call_tool`, mỗi lần gọi khởi động server, hỏi rồi đóng. Chi tiết ở trang MCP.

## Thư mục `.acc/` và symlink

Mô tả: với repo có `delivery: local`, `acc sync` ghi những gì ACC sở hữu vào `.acc/` (loại khỏi git qua `.git/info/exclude`) rồi tạo symlink cho từng tool: `.acc/rules/<id>.md` được link từ `.cursor/rules/acc/<id>.mdc`, `.kiro/steering/acc-<id>.md`, `.claude/rules/acc/<id>.md`; `.acc/skills/` được link từ `.kiro/skills`, `.claude/skills`, `.agents/skills`. `.acc/manifest.json` ghi đường nào là link, đường nào là bản sao. Không tạo được link (Windows không quyền, `EPERM`) hoặc đặt `defaults.link: copy` thì ACC ghi bản sao và theo dõi hash.

- **Mở ở đâu:** Không có (không có trang riêng). Kết quả hiện ở trạng thái drift của [Workspaces](/workspaces).
- **CLI / MCP:** `acc sync [repo]`, `acc status [repo]`, `acc restore [repo]`.
- **Cài đặt:** `defaults.link` (`auto|copy`) và `defaults.delivery` (`local|commit`) trong `acc.config.yaml`.
- **Giới hạn:** với `delivery: commit` không tạo link, các file là file thật để commit. File MCP, hook, `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.local.md` và `.codex/config.toml` luôn là file thật. File ACC ghi trước đây chỉ bị thay bằng link khi chưa bị sửa tay, nếu không sẽ báo `kept-modified` và để nguyên. Spec Kit giữ `.specify/` và `specs/` ở gốc repo.

## MCP servers

Mô tả: trang hiện cấu hình MCP dùng chung từ `registry/mcp/servers.yaml`: server, transport, lệnh hoặc URL, biến môi trường (chỉ dạng `${env:TÊN}`), profile, adapter nhận và trạng thái. Bản mặc định chỉ có server `agent-control-center` chạy `acc mcp serve`. Nếu `acc lint` có lỗi, một khung cảnh báo liệt kê chúng.

- **Mở ở đâu:** [Library › MCP servers](/library/mcp) (nhóm Wiring).
- **CLI / MCP:** `acc mcp list` in `<id> <lệnh hoặc url>` của mỗi server trong registry. `acc mcp serve [--workspace <id>]` chạy server.
- **Cài đặt:** `registry/mcp/servers.yaml`. Cách ghi entry cho từng agent nằm ở trang MCP.
- **Giới hạn:** trang chỉ xem. Công tắc **Enabled** chỉ đổi trên màn hình, không lưu. Nút **Preview sync** chưa gắn hành động, nút **Add server** chưa dùng được. Dòng `acc mcp sync` hiện trên trang không phải lệnh CLI có thật.

## Hooks

Mô tả: trang hiện hook trong `registry/hooks/` (mặc định `session-start.json`: sự kiện `sessionStart`, lệnh `acc sync --quiet`), sự kiện chuẩn, tên sự kiện gốc của từng adapter và trạng thái drift. Khung bên phải cho biết hook đi tới file nào của mỗi adapter và số drift. Hook ghi nhận phiên và chạy sync đầu phiên.

- **Mở ở đâu:** [Library › Hooks](/library/hooks) (nhóm Wiring).
- **CLI / MCP:** `acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--kiro-agent name] [--dry-run]`, `acc hooks uninstall [ws...|--all] [--target t]`, `acc hooks status [--json]`, `acc hooks probe on|off`.
- **Cài đặt:** `registry/hooks/*.json`. Sau khi nâng cấp gói, chạy lại `acc hooks install`.
- **Giới hạn:** trang chỉ xem, công tắc **Enabled** không lưu. Codex cần tin cậy hook một lần trong `/hooks` (tin cậy theo hash). Hook lệnh của Kiro không được in ra stdout khi thoát 0 vì nội dung đó vào ngữ cảnh agent.

## Architecture

Mô tả: mỗi workspace đã đăng ký có một sơ đồ kiến trúc do Archify vẽ từ mã nguồn, cùng một sơ đồ tổng (`overview.html`) có một node cho mỗi repo, bấm node mở sơ đồ repo và có nút Back. Trang có cột danh sách bên trái, khung hiển thị bên phải và nút **Build all** hoặc build từng repo. Cạnh phụ thuộc giữa các workspace chỉ có khi tìm thấy bằng chứng trong dependency, nếu không kết quả ghi `none found`.

- **Mở ở đâu:** [Library › Architecture](/library/archify) (nhóm Wiring). Chọn repo bằng `?repo=<id>`.
- **CLI / MCP:** `acc archify build [--workspace <id>]`. Không có tool MCP.
- **Cài đặt:** file nằm ở `<ACC_HOME>/archify/repos/` (`overview.html`, `repo-<id>.html`, thư mục làm việc `<id>/`). Archify chạy với `ARCHIFY_UPDATE_CHECK_DISABLED=1` và `ARCHIFY_UPDATE_NOTICE_DISABLED=1`.
- **Giới hạn:** ACC không ghi gì vào repo của bạn. Nút build trên web chỉ nhận yêu cầu từ máy cục bộ. `--workspace` với id lạ báo `Unknown workspace`. Một repo build lỗi thì các repo khác vẫn build, kết quả báo từng dòng `ok` hay `failed`.

## Versions

Mô tả: trang theo dõi bản phát hành của bộ rule (`rules@x.y.z`): bản mới nhất (`rulesVersion` trong `acc.config.yaml`), số workspace và máy đang ở bản mới nhất, số rule, skill, prompt, changelog (từ git tag `rules@*`, mới nhất trước), phân bố phiên bản và bảng workspace theo máy.

- **Mở ở đâu:** [Library › Versions](/library/versions) (nhóm Release).
- **CLI / MCP:** `acc release patch|minor|major`. MCP: `get_rules` và `get_skill` trả `rulesVersion` trong kết quả.
- **Cài đặt:** `rulesVersion` trong `acc.config.yaml`.
- **Giới hạn:** `acc release` tăng `rulesVersion`, thêm mục vào `CHANGELOG.md`, rồi commit `chore: Release rules@<bản>` và gắn tag `rules@<bản>` nếu có `.git`. Lệnh từ chối chạy trong registry của gói đã cài (`node_modules` hoặc registry đóng gói), phải chạy trong bản clone hoặc dùng `--registry <clone>`. Nút **New release** chưa dùng được. Danh sách thay đổi mỗi bản lấy từ tiêu đề commit chạm `registry/`, phân loại `added`, `changed`, `removed` theo từ đầu tiêu đề.

## Tạo rule, skill, agent mới

Mô tả: ba lệnh tạo khung file và chạy lint ngay.

- **Mở ở đâu:** Không có (chỉ CLI).
- **CLI / MCP:** `acc rule new <id>` tạo `registry/rules/base/<id>.md` (`activation: manual`, `priority: 50`). `acc skill new <id>` tạo `registry/skills/<id>/SKILL.md` (`invocation: manual`). `acc agent new <id>` tạo `registry/agents/<id>.md` (`tools: [read]`).
- **Cài đặt:** `--registry <dir>`, `ACC_REGISTRY` hoặc `ACC_ROOT` chọn registry nhận file.
- **Giới hạn:** `id` phải là kebab-case. Lệnh từ chối ghi đè file có sẵn. Lệnh in `created <đường dẫn>` rồi `ok registry`, nếu lint lỗi thì in lỗi và thoát mã 1.

## Chưa có

- Tạo hoặc sửa rule, skill, prompt, agent từ giao diện: các nút **New rule**, **New prompt**, **Edit prompt**, **New agent** có nhãn `later` hoặc `Coming later` (thiết kế trong `docs/design`).
- Thêm server MCP và xem trước sync từ giao diện: nút **Add server** chưa dùng được, **Preview sync** chưa có hành động, `acc mcp sync` không tồn tại trong CLI (hiện trên trang MCP).
- Ghi hồ sơ agent ra file của từng adapter (`.kiro/agents/<tên>.json`, `.claude/agents/<tên>.md`, mục vai trò trong `AGENTS.md`): bảng hỗ trợ trên trang Agents mô tả kế hoạch, chưa adapter nào làm.
- Tạo bản phát hành từ giao diện: nút **New release** chưa dùng được, dùng `acc release`.
- Công tắc bật tắt MCP server và hook có lưu: hiện chỉ đổi trên màn hình.
- Đếm số lần chạy prompt: cột `0 runs` là chữ cố định.
- `acc tools install <id> --yes` và `acc workspace add` (trong thiết kế ban đầu): CLI hiện không có `--yes` cho `install` và không có lệnh `workspace add` (dùng `acc sync` với `--tools`, `--skip-tools`).
