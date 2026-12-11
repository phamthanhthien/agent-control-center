---
title: Đóng gói và cài trên máy khác
order: 14
icon: tag
summary: Gói @ptthien/acc trên npmjs.com, cách cài, nâng cấp, phát hành và các kiểm tra trước khi publish.
---

# Đóng gói và cài trên máy khác

ACC là công cụ cá nhân. Bạn tự cài gói public `@ptthien/acc` từ npmjs.com trên máy của mình. Không có server ACC, không có tài khoản, và không có chế độ nhóm hay đồng bộ nhiều máy.

## Gói `@ptthien/acc`
Một gói duy nhất chứa CLI, MCP server, shim hook, registry (`pack/`) và dashboard (`dashboard/`). Gói public trên npmjs.com, không cần token. Phiên bản hiện tại trong `packages/acc/package.json` là `0.1.1`.

- **Mở ở đâu:** [About](/settings/about) cho bản build đang chạy
- **CLI / MCP:** `pnpm build` rồi `pnpm --filter @ptthien/acc pack` để tạo tarball
- **Cài đặt:** `engines.node >= 22.16.0`. `files` gồm `bin`, `dist`, `pack`, `dashboard`. `publishConfig` là `registry: https://registry.npmjs.org`, `access: public`, `provenance: true`
- **Giới hạn:** `registry/` nằm trong gói nên mỗi lần sửa rule phải phát hành lại gói. Mô hình `multilingual-e5-small` của memory không nằm trong gói, nó tải về `~/.acc/models`

## Cài bằng npm
Cài global để `acc` có trong PATH và có thư mục cài ổn định.

```sh
npm i -g @ptthien/acc
acc init
acc sync .
acc hooks install
acc dashboard
```

- **Mở ở đâu:** Không có
- **CLI / MCP:** `npm i -g @ptthien/acc`, sau đó `acc init`, `acc sync .`, `acc hooks install`, `acc dashboard`
- **Cài đặt:** `--registry <dir>`, `ACC_REGISTRY`, `ACC_ROOT` trỏ lệnh tới một thư mục registry khác (ví dụ một clone)
- **Giới hạn:** Không cài bằng `npx`. `npx` không đưa `acc` vào PATH, và đường dẫn nó ghi nằm trong cache npx, npm có thể xoá hoặc thay, khi đó MCP và hook ngừng chạy. `acc doctor` cảnh báo khi `acc` chạy từ thư mục `_npx`

## Nâng cấp và `acc hooks install`
Sau khi nâng cấp gói, chạy lại `acc hooks install`. Lệnh sao chép script hook từ bản cài hiện tại vào `~/.acc/bin` và ghi lại hook cho các repo đã chọn.

- **Mở ở đâu:** [Health](/settings/health) hiển thị cảnh báo script hook cũ
- **CLI / MCP:** `acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--kiro-agent name] [--dry-run]`, `acc hooks status [--json]`, `acc hooks uninstall [ws...|--all] [--target t]`
- **Cài đặt:** `--kiro-agent <name>` chọn agent của kiro-cli nhận hook; tên không được bắt đầu bằng `kirocrew-`
- **Giới hạn:** `acc doctor` báo `hook script is outdated (acc hooks install)` khi script đã cài khác bản trong gói. Hook chạy bằng đường dẫn node tuyệt đối; nếu node đó mất, hook không chạy được

## Registry của bản cài
Bản cài dùng registry đóng gói trong `pack/` (`acc.config.yaml`, `registry/`, nguồn shim). Thứ tự tìm registry: `--registry` hoặc `ACC_REGISTRY`, rồi `ACC_ROOT`, rồi `accPath` trong `machine.yaml`, rồi `pack/` của gói, rồi tìm ngược từ thư mục hiện tại, cuối cùng là clone đang chạy module.

- **Mở ở đâu:** [Paths & database](/settings/system), dòng **Registry**
- **CLI / MCP:** `acc doctor` in dòng `root <đường dẫn> (from <nguồn>)`
- **Cài đặt:** `accPath` trong `~/.acc/machine.yaml`. Muốn dùng registry đóng gói, xoá `accPath` hoặc đặt nó về thư mục `pack/` của gói
- **Giới hạn:** `acc doctor` cảnh báo khi bản cài đọc registry không phải `pack/` của chính nó, ví dụ `accPath` cũ trỏ vào một clone. `acc release` từ chối chạy trên registry nằm trong bản cài

## Phát hành gói
`pnpm release:package patch|minor|major` chỉ đổi `version` trong `packages/acc/package.json`, không commit và không tag. Bạn commit, rồi đẩy tag `acc-v<version>`. Workflow `Publish` kiểm tag khớp version, chạy đủ bước verify (lint, format, typecheck, build, test, benchmark hook), chạy `check:pack`, cài thử tarball rồi đưa đúng tarball đó lên npmjs.com ở trạng thái staged (`npm stage publish`, npm trusted publishing, kèm provenance). Gói chưa công khai cho đến khi bạn duyệt: mở npmjs.com (tab Staged Packages) hoặc chạy `npm stage approve <id>` (hỏi 2FA). Không lưu token nào. Sau bước staged, workflow tạo một GitHub Release tên `acc <version>` cho tag, với mục `CHANGELOG.md` tương ứng làm ghi chú (`scripts/changelog-section.sh`). Job thất bại nếu mục đó thiếu hoặc rỗng.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `pnpm release:package patch|minor|major`
- **Cài đặt:** Workflow `.github/workflows/publish.yml`, chạy khi đẩy tag `acc-v<version>`, quyền `id-token: write` chỉ ở job publish
- **Giới hạn:** Không có tag thì không stage. Job cần npm CLI từ 11.15.0 (workflow tự nâng cấp nếu bản kèm Node cũ hơn). Trước bản đầu tiên, thêm workflow `publish.yml` của repo này làm trusted publisher của `@ptthien/acc` trên npmjs.com

## Phát hành rules (`acc release`)
`acc release` tách khỏi phát hành gói. Lệnh chỉ tăng `rulesVersion` và gắn tag `rules@x.y.z` trong một clone.

- **Mở ở đâu:** [Versions](/library/versions)
- **CLI / MCP:** `acc release patch|minor|major`
- **Cài đặt:** `rulesVersion` trong `acc.config.yaml`
- **Giới hạn:** Từ chối chạy khi registry nằm trong `node_modules` hoặc là `pack/` của bản cài

## Kiểm tra trước khi publish
Hai script kiểm tra tarball. `check:pack` đọc `npm pack --dry-run --json` và dừng khi tarball có file cá nhân (`.agents/`, `.env*`, `*.db`, `machine.yaml`, `apps/web/src`, thư mục project-rules, `docs/`, file test), file native (`.node`, `.dylib`, `.so`, `.dll`) hoặc `sharp`. `check:install` cài tarball vào prefix tạm với `ACC_HOME`, `HOME` và `USERPROFILE` tạm rồi chạy CLI, khởi động server cục bộ (`acc server start`), gọi endpoint health có xác thực và dừng nó.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `pnpm --filter @ptthien/acc check:pack`, `pnpm --filter @ptthien/acc check:install -- --tarball <file>`
- **Cài đặt:** `check:install` nhận thêm `--dashboard` (cổng 3999) và `--space` (chạy lại trong thư mục có dấu cách)
- **Giới hạn:** Job CI `Pack and install` (macOS, Windows) chạy cả hai kiểm tra, quyền `contents: read`, không publish. `check:pack` cũng chặn khối `profiles:` trong `acc.config.yaml` đóng gói và thất bại khi tarball lớn hơn mốc kích thước trong `packages/acc/scripts/pack-budget.json` quá 10% (11,3 MB sau khi nén, có dashboard, lúc ghi mốc). Chỉ nâng mốc trong file đó khi gói tăng kích thước có chủ đích

## Không dùng cho nhóm hoặc nhiều máy
ACC không có đồng bộ giữa các máy và không có tính năng nhóm. Dữ liệu ở `~/.acc` của từng máy. Mỗi máy cài gói riêng, chạy `acc init` riêng và có `machineId` riêng.

- **Mở ở đâu:** [Machines](/settings/machines) cho máy hiện tại
- **CLI / MCP:** Không có
- **Cài đặt:** Không có
- **Giới hạn:** Team Center (Phase 2) bị hoãn từ 30/11/2026. Không có `acc registry pull`; registry luôn đi cùng phiên bản gói. Muốn máy thứ hai dùng cùng rule, cài cùng phiên bản gói trên máy đó

## Chưa có
- Team Center và đồng bộ dữ liệu giữa các máy. Hoãn, không có trong code.
- Tự cập nhật CLI.
- Phân phối dashboard bằng Docker.
- MCP qua HTTP. Cổng 3738 trên [Paths & database](/settings/system) chỉ là chỗ dành sẵn và bị khoá.
