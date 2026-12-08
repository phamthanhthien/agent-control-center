# Kế hoạch đóng gói ACC để chạy bằng `npx`

> Trạng thái: v0.2 · cập nhật 30/11/2026 (bước 1–7 và 9 xong, bước 8 có workflow nhưng chưa chạy) · Owner: Thiên
> Ngoài phạm vi Phase 1 (`docs/spec-phase1.md`). Bắt đầu sau khi xong M8 (dogfood).

## Quyết định đã chốt (26/11/2026, Q4 chốt 30/11/2026)

| # | Quyết định |
|---|---|
| Q1 | ~~Publish lên GitHub Packages (private)~~. Đổi 08/12/2026: publish lên **npmjs.com (public)** bằng npm trusted publishing, các mục bên dưới là ghi chép lịch sử |
| Q2 | Registry **nằm chung repo**, đóng gói trong package |
| Q3 | Scope `@ptthien`; package CLI là `@ptthien/acc` (scope GitHub phải viết thường) |
| Q4 | **Một gói duy nhất**: dashboard nằm trong `@ptthien/acc` (thư mục `dashboard/`), không tách `@ptthien/acc-dashboard`. Chốt 30/11/2026 theo báo cáo standalone: bản standalone 52 MB, nén còn khoảng 2.8 MB |

ACC là công cụ dùng cá nhân. Chủ máy tự cài package private trên máy của mình; tài liệu dưới đây không viết cho việc triển khai cho nhóm.

## Hiện trạng ảnh hưởng đến đóng gói

- `@acc/cli` là `private`, phụ thuộc `workspace:*` vào 9 package nội bộ, bin trỏ vào `dist/bin.js` của bản build cục bộ.
- Mọi lệnh cần `acc.config.yaml` và `registry/`. `findAccRoot` tìm ngược lên từ thư mục hiện tại; `~/.acc/machine.yaml` lưu `accPath`.
- `acc.config.yaml` từng chứa danh sách `workspaces` theo từng người (5 repo của chủ máy); đã bỏ ở bước 3.
- `registry/` nặng khoảng 62 KB (36 file, không tính `.DS_Store`).
- Shim hook đã là một file độc lập (`bundleHook()` trong `packages/hooks-runtime/src/bundle.ts`), đọc nguồn từ `src/hot` lúc chạy.
- Dashboard là Next.js 16.4.6 (`cacheComponents`, `partialPrefetching`); từ bước 2 `catalog.ts` và `dashboard.ts` dùng `resolveAccRoot`.
- Cần Node >= 22.16 (`node:sqlite` có FTS5).

## Việc phải đưa vào các brief đóng gói sau

- Memory: `sqlite-vec` (bản native theo nền tảng) và mô hình `multilingual-e5-small`. Mô hình tải về `~/.acc/models`, không nằm trong package.
- Node `>= 22.16` (FTS5 của `node:sqlite`): kiểm tra ở đầu `bin` và ghi trong `engines`.
- Đóng gói `acc.config.yaml` và `registry/` vào `pack/` cạnh `dist/` (đường dẫn mà `packagedAccRoot` đang tìm).

## Các bước

1. **Thử Next standalone (nửa ngày).** ✅ Xong 30/11/2026 (brief `acc-pack-standalone`, Q4 chốt một gói). Bật `output: 'standalone'` cho `apps/web`, chạy bằng `node server.js`, đo kích thước, kiểm tra `cacheComponents` và `partialPrefetching` chạy ổn. Kết quả quyết định gộp chung gói hay tách `@ptthien/acc-dashboard`.
2. **Tìm registry không phụ thuộc `process.cwd()`.** ✅ Xong 30/11/2026 (brief `acc-pack-resolve-config`). Một hàm `resolveAccRoot` trong `@acc/core` (`packages/core/src/root.ts`), dùng cho CLI, MCP và dashboard. Thứ tự: biến môi trường `ACC_REGISTRY` hoặc `ACC_ROOT` (thư mục chứa `acc.config.yaml` và `registry/`; cờ toàn cục `--registry <dir>` đặt `ACC_REGISTRY` và thắng `ACC_ROOT`), `accPath` trong `machine.yaml`, thư mục `pack/` đóng gói cạnh `dist/` (tìm qua `import.meta.url`), tìm ngược từ cwd, cuối cùng là clone mà module đang chạy từ đó. `findAccRoot` chỉ còn là bước tìm ngược.
3. **Tách `acc.config.yaml`.** ✅ Xong 30/11/2026 (cùng brief). Đã bỏ danh sách `workspaces` khỏi `acc.config.yaml`; `workspaces` là tuỳ chọn. Repo đăng ký trong bảng `workspaces` của `acc.db` bằng `acc sync <repo>`, id là tên thư mục. Danh sách `workspaces` cục bộ trong yaml vẫn được đọc (đặt `profileId` cho repo mới, và bật kiểm tra tên thư mục trong `acc lint`). Lint chấp nhận id có trong DB.
   Profiles (chỉ hiển thị, `acc sync` không đọc) cũng là dữ liệu cá nhân: khối `profiles:` nằm trong `<ACC_HOME>/machine.yaml` (mặc định `~/.acc/machine.yaml`), `acc.config.yaml` đóng gói không có khối này (`check-pack` chặn). `loadProfiles` trong `@acc/core` gộp: khối `profiles:` trong `acc.config.yaml` của clone vẫn được đọc, profile cá nhân thắng theo id. Brief `acc-profiles-local`.
4. **Bundle CLI.** ✅ Xong 30/11/2026 (brief `acc-pack-bundle`). Package `packages/acc` (`@ptthien/acc`, thư mục này là gói phát hành; `@acc/cli` vẫn là package của workspace). `scripts/build.mjs` dùng `esbuild` gộp `@acc/cli`, `core`, `db`, `mcp`, `hooks-runtime` và năm adapter vào `dist/` (ESM, tách chunk). Mọi package bên thứ ba (`drizzle-orm`, `yaml`, `sqlite-vec`, `@huggingface/transformers`, `@modelcontextprotocol/sdk`, `zod`, `diff`) giữ làm dependency; script build dừng nếu bundle import thêm gói không khai báo. `pack/` được sinh lúc build/`prepack` (không commit bản thứ hai của `registry/`): `acc.config.yaml`, `registry/` và `pack/hot/*.ts` (nguồn shim, `bundleHook()` đọc từ đây). `dist/acc-hook.mjs` là shim dựng sẵn, `dist/resync.js` là script re-sync của hook.
5. **Chuẩn hoá `package.json`.** ✅ Xong cùng brief: `name`, `bin`, `files` (`bin`, `dist`, `pack`), `engines.node >= 22.16.0`, `publishConfig.registry`, `version 0.1.0`. `bin/acc.js` kiểm tra Node trước khi nạp bundle. `acc init` chạy từ gói mà không có clone ghi `accPath` là `pack/`. `sqlite-vec` được tìm từ chính gói đã cài (`nativeRequire`). Chưa publish.
6. **Dashboard.** ✅ Xong 30/11/2026 (brief `acc-pack-dashboard`). `acc dashboard [--port 3456] [--no-open]` (mặc định 3456 như `next dev`, không tự đổi cổng khi bị chiếm) chạy `dashboard/apps/web/server.js` của gói, bind `127.0.0.1`, đặt `ACC_ROOT` từ `resolveAccRoot`, rồi mở trình duyệt. Q4: một gói duy nhất. Standalone chạy được với `cacheComponents` và `partialPrefetching`; `packages/acc/scripts/build.mjs --web` (chạy trong `prepack`) build `apps/web` với `NEXT_PRIVATE_STANDALONE=1` và chép `server.js`, `.next` và `.next/static` vào `dashboard/` (không chép `node_modules`). `next`, `react`, `react-dom` là dependency của gói nên `sqlite-vec` và `next` được tìm từ `node_modules` của bản cài. Tarball khoảng 2.8 MB, 12.5 MB sau khi giải nén. `output: 'standalone'` chưa ghi vào `apps/web/next.config.ts` (sửa file đó làm `next dev` đang chạy tự khởi động lại); thêm dòng đó khi tiện thì biến môi trường là thừa.
7. **Kiểm tra bản đóng gói.** ✅ Xong 30/11/2026 (brief `acc-pack-verify-docs`). `packages/acc/scripts/pack-install-check.mjs` cài tarball bằng `npm install --global --prefix <tmp>` (không đụng prefix thật), đặt `<tmp>/bin` lên PATH, dùng `ACC_HOME`, `HOME` và `USERPROFILE` tạm, rồi chạy `acc --help`, `init`, `sync` một repo git giả, `hooks install|status`, `doctor`, `sessions`, `memory doctor`, `--registry <dir>` và `ACC_REGISTRY`, `acc mcp serve` (gửi `initialize`, đóng stdin, phải thoát sạch) và tuỳ chọn `--dashboard` (cổng 3999). `--space` chạy lại trong thư mục có dấu cách. `packages/acc/scripts/check-pack.mjs` đọc `npm pack --dry-run --json` và dừng khi tarball có tệp cá nhân (`.agents/`, `.env*`, `*.db`, `machine.yaml`, `apps/web/src`, thư mục project-rules, `docs/`, file test), tệp native (`.node`, `.dylib`, `.so`, `.dll`) hoặc `sharp`. Job CI `Pack and install` (macOS, Windows) chạy cả hai, `contents: read`, không publish. Ghi đè registry: cờ toàn cục `--registry <đường-dẫn>` và `ACC_REGISTRY` đặt trước `ACC_ROOT`; chạy được trong bản cài (kiểm trong script).
8. **Phát hành.** 🟡 Workflow đã có, chưa chạy. `pnpm release:package patch|minor|major` chỉ đổi `version` trong `packages/acc/package.json` (không commit, không tag). `.github/workflows/publish.yml` chạy khi đẩy tag `acc-v<version>`, kiểm tag khớp version, build, `check:pack`, cài thử tarball, rồi `npm publish` đúng tarball đã kiểm, với `NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` và `permissions.packages: write`. `acc release` vẫn chỉ tăng `rulesVersion` và tag `rules@x.y.z` trong một clone; nó từ chối chạy khi registry nằm trong `node_modules` hoặc là `pack/` của bản cài. **Còn lại cho owner:** xác nhận `GITHUB_TOKEN` đủ quyền ghi package cho repo này (nếu không, thêm secret riêng và đổi tên trong workflow), rồi tự đẩy tag đầu tiên.
9. **Tài liệu.** ✅ Xong 30/11/2026. README giữ phần chạy từ source cho clone này và thêm mục "Install from GitHub Packages": `.npmrc` với `@ptthien:registry=https://npm.pkg.github.com` và token `read:packages` (chỗ trống `YOUR_GITHUB_TOKEN`), cài bằng `npm i -g @ptthien/acc` rồi `acc init`, `acc sync .`, `acc hooks install`, `acc dashboard`. Cài global là đường chính: `registry/mcp/servers.yaml` chạy `command: acc`, `acc sync` ghi thành node cộng đường dẫn tuyệt đối tới `bin/acc.js` của bản cài; với `npx` đường dẫn đó nằm trong cache npx, npm có thể xoá hoặc thay, nên MCP và hook hỏng. `npx` cũng không đưa `acc` vào PATH. Sau khi nâng cấp phải chạy lại `acc hooks install`. `acc doctor` cảnh báo khi shim cũ, khi `acc` không có trong PATH hoặc chạy từ cache npx, và in registry đang dùng cùng nguồn của nó (`env`, `machine.yaml`, `packaged`, `cwd`, `clone`), cảnh báo khi bản cài đọc registry không phải `pack/` của chính nó.

## Thứ tự và ước lượng

Thứ tự đã làm: 1 → 2 → 3 → 4 → 5 → 6 → 7 → 9 → 8 (workflow viết xong, chưa chạy).

Khoảng 4–5 ngày cho CLI, thêm 1–2 ngày cho dashboard nếu bước 1 cho kết quả tốt. Chưa đo.

## Đánh đổi của Q2 (registry trong package)

- Mỗi lần sửa rule phải release package. Với một người dùng thì chấp nhận được.
- Registry luôn khớp phiên bản CLI, không cần `acc registry pull`, không có xung đột khi pull.

## Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Bước 2 đụng `engine.ts` và nhiều test dùng `findAccRoot` | Đổi qua một hàm resolve duy nhất, giữ hành vi cũ làm bước cuối |
| Next standalone không chạy với `cacheComponents` | Thử ở bước 1, nếu lỗi thì dashboard vẫn chạy từ source |
| Nguồn `src/hot` không có trong bản bundle | Nhúng thành chuỗi lúc build, test bằng `npm pack` ở bước 7 |
| Token GitHub Packages của máy | README hướng dẫn `.npmrc`; không đặt token trong repo |

## Không làm

- Phân phối dashboard bằng Docker.
- Tự cập nhật CLI.
- Đồng bộ dữ liệu giữa các máy.
- Team Center / Phase 2 tạm hoãn 30/11/2026 (chính sách AI của công ty); ACC dùng cá nhân, cài bằng package.
