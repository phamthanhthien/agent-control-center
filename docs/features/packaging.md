---
title: Đóng gói và cài trên máy khác
order: 14
icon: tag
summary: Gói @phamthanhthien/acc trên GitHub Packages, cách cài, nâng cấp, phát hành và các kiểm tra trước khi publish.
---

# Đóng gói và cài trên máy khác

ACC là công cụ cá nhân. Chủ máy tự cài gói private `@phamthanhthien/acc` trên máy của mình. Không có server ACC, không có tài khoản, và không có chế độ nhóm hay đồng bộ nhiều máy.

## Gói `@phamthanhthien/acc`
Một gói duy nhất chứa CLI, MCP server, shim hook, registry (`pack/`) và dashboard (`dashboard/`). Gói private, không có trên npmjs.com và cần token GitHub có quyền `read:packages`. Phiên bản hiện tại trong `packages/acc/package.json` là `0.1.0`.

- **Mở ở đâu:** [About](/settings/about) cho bản build đang chạy
- **CLI / MCP:** `pnpm build` rồi `pnpm --filter @phamthanhthien/acc pack` để tạo tarball
- **Cài đặt:** `engines.node >= 22.16.0`. `files` gồm `bin`, `dist`, `pack`, `dashboard`. `publishConfig.registry` là `https://npm.pkg.github.com`
- **Giới hạn:** `registry/` nằm trong gói nên mỗi lần sửa rule phải phát hành lại gói. Mô hình `multilingual-e5-small` của memory không nằm trong gói, nó tải về `~/.acc/models`

## Cài bằng npm từ GitHub Packages
Đặt vào `~/.npmrc` (hoặc `.npmrc` của dự án) token của bạn, rồi cài global để `acc` có trong PATH và có thư mục cài ổn định.

```text
@phamthanhthien:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=YOUR_GITHUB_TOKEN
```

```sh
npm i -g @phamthanhthien/acc
acc init
acc sync .
acc hooks install
acc dashboard
```

- **Mở ở đâu:** Không có
- **CLI / MCP:** `npm i -g @phamthanhthien/acc`, sau đó `acc init`, `acc sync .`, `acc hooks install`, `acc dashboard`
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
`pnpm release:package patch|minor|major` chỉ đổi `version` trong `packages/acc/package.json`, không commit và không tag. Bạn commit, rồi đẩy tag `acc-v<version>`. Workflow `Publish` kiểm tag khớp version, build, chạy `check:pack`, cài thử tarball rồi publish đúng tarball đó bằng `secrets.GITHUB_TOKEN`.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `pnpm release:package patch|minor|major`
- **Cài đặt:** Workflow `.github/workflows/publish.yml`, chạy khi đẩy tag `acc-v<version>`, quyền `packages: write`
- **Giới hạn:** Không có tag thì không publish. Theo `docs/plan-packaging.md`, workflow đã viết nhưng chưa chạy lần nào; chủ máy cần xác nhận `GITHUB_TOKEN` đủ quyền ghi package cho repo rồi tự đẩy tag đầu tiên

## Phát hành rules (`acc release`)
`acc release` tách khỏi phát hành gói. Lệnh chỉ tăng `rulesVersion` và gắn tag `rules@x.y.z` trong một clone.

- **Mở ở đâu:** [Versions](/library/versions)
- **CLI / MCP:** `acc release patch|minor|major`
- **Cài đặt:** `rulesVersion` trong `acc.config.yaml`
- **Giới hạn:** Từ chối chạy khi registry nằm trong `node_modules` hoặc là `pack/` của bản cài

## Kiểm tra trước khi publish
Hai script kiểm tra tarball. `check:pack` đọc `npm pack --dry-run --json` và dừng khi tarball có file cá nhân (`.agents/`, `.env*`, `*.db`, `machine.yaml`, `apps/web/src`, thư mục project-rules, `docs/`, file test), file native (`.node`, `.dylib`, `.so`, `.dll`) hoặc `sharp`. `check:install` cài tarball vào prefix tạm với `ACC_HOME`, `HOME` và `USERPROFILE` tạm rồi chạy CLI.

- **Mở ở đâu:** Không có
- **CLI / MCP:** `pnpm --filter @phamthanhthien/acc check:pack`, `pnpm --filter @phamthanhthien/acc check:install -- --tarball <file>`
- **Cài đặt:** `check:install` nhận thêm `--dashboard` (cổng 3999) và `--space` (chạy lại trong thư mục có dấu cách)
- **Giới hạn:** Job CI `Pack and install` (macOS, Windows) chạy cả hai kiểm tra, quyền `contents: read`, không publish. `check:pack` cũng chặn khối `profiles:` trong `acc.config.yaml` đóng gói

## Không dùng cho nhóm hoặc nhiều máy
ACC không có đồng bộ giữa các máy và không có tính năng nhóm. Dữ liệu ở `~/.acc` của từng máy. Mỗi máy cài gói riêng, chạy `acc init` riêng và có `machineId` riêng.

- **Mở ở đâu:** [Machines](/settings/machines) cho máy hiện tại
- **CLI / MCP:** Không có
- **Cài đặt:** Không có
- **Giới hạn:** Team Center (Phase 2) bị hoãn từ 30/11/2026. Không có `acc registry pull`; registry luôn đi cùng phiên bản gói. Muốn máy thứ hai dùng cùng rule, cài cùng phiên bản gói trên máy đó

## Chưa có
- Team Center và đồng bộ dữ liệu giữa các máy (spec-phase1 §Phase 2, `docs/plan-packaging.md` mục "Không làm"). Hoãn, không có trong code.
- Tự cập nhật CLI (`docs/plan-packaging.md`, "Không làm").
- Phân phối dashboard bằng Docker (`docs/plan-packaging.md`, "Không làm").
- MCP qua HTTP. Cổng 3738 trên [Paths & database](/settings/system) chỉ là chỗ dành sẵn và bị khoá (spec-phase1).
