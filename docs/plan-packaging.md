# Kế hoạch đóng gói ACC để chạy bằng `npx`

> Trạng thái: Draft v0.1 · 26/11/2026 · Owner: Thiên
> Ngoài phạm vi Phase 1 (`docs/spec-phase1.md`). Bắt đầu sau khi xong M8 (dogfood).

## Quyết định đã chốt (26/11/2026)

| # | Quyết định |
|---|---|
| Q1 | Publish lên **GitHub Packages (private)** |
| Q2 | Registry **nằm chung repo**, đóng gói trong package |
| Q3 | Scope `@phamthanhthien`; package CLI là `@phamthanhthien/acc` (scope GitHub phải viết thường) |
| Q4 | Dashboard phân phối bằng `npx` hoặc chung gói; quyết định sau bước 1 (đo kích thước standalone) |

## Hiện trạng ảnh hưởng đến đóng gói

- `@acc/cli` là `private`, phụ thuộc `workspace:*` vào 9 package nội bộ, bin trỏ vào `dist/bin.js` của bản build cục bộ.
- Mọi lệnh cần `acc.config.yaml` và `registry/`. `findAccRoot` tìm ngược lên từ thư mục hiện tại; `~/.acc/machine.yaml` lưu `accPath`.
- `acc.config.yaml` từng chứa danh sách `workspaces` theo từng người (5 repo `example-*`); đã bỏ ở bước 3.
- `registry/` nặng khoảng 76 KB.
- Shim hook đã là một file độc lập (`bundleHook()` trong `packages/hooks-runtime/src/bundle.ts`), đọc nguồn từ `src/hot` lúc chạy.
- Dashboard là Next.js 16.4.6 (`cacheComponents`, `partialPrefetching`); `catalog.ts` và `dashboard.ts` gọi `findAccRoot(process.cwd())`.
- Cần Node >= 22.16 (`node:sqlite` có FTS5).

## Việc phải đưa vào các brief đóng gói sau

- Memory: `sqlite-vec` (bản native theo nền tảng) và mô hình `multilingual-e5-small`. Mô hình tải về `~/.acc/models`, không nằm trong package.
- Node `>= 22.16` (FTS5 của `node:sqlite`): kiểm tra ở đầu `bin` và ghi trong `engines`.
- Đóng gói `acc.config.yaml` và `registry/` vào `pack/` cạnh `dist/` (đường dẫn mà `packagedAccRoot` đang tìm).

## Các bước

1. **Thử Next standalone (nửa ngày).** Bật `output: 'standalone'` cho `apps/web`, chạy bằng `node server.js`, đo kích thước, kiểm tra `cacheComponents` và `partialPrefetching` chạy ổn. Kết quả quyết định gộp chung gói hay tách `@phamthanhthien/acc-dashboard`.
2. **Tìm registry không phụ thuộc `process.cwd()`.** ✅ Xong 30/11/2026 (brief `acc-pack-resolve-config`). Một hàm `resolveAccRoot` trong `@acc/core` (`packages/core/src/root.ts`), dùng cho CLI, MCP và dashboard. Thứ tự: biến môi trường `ACC_REGISTRY` hoặc `ACC_ROOT` (thư mục chứa `acc.config.yaml` và `registry/`; cờ toàn cục `--registry <dir>` đặt `ACC_REGISTRY` và thắng `ACC_ROOT`), `accPath` trong `machine.yaml`, thư mục `pack/` đóng gói cạnh `dist/` (tìm qua `import.meta.url`), tìm ngược từ cwd, cuối cùng là clone mà module đang chạy từ đó. `findAccRoot` chỉ còn là bước tìm ngược.
3. **Tách `acc.config.yaml`.** ✅ Xong 30/11/2026 (cùng brief). Đã bỏ danh sách `workspaces` khỏi `acc.config.yaml`; `workspaces` là tuỳ chọn. Repo đăng ký trong bảng `workspaces` của `acc.db` bằng `acc sync <repo>`, id là tên thư mục. Danh sách `workspaces` cục bộ trong yaml vẫn được đọc (đặt `profileId` cho repo mới, và bật kiểm tra tên thư mục trong `acc lint`). Lint chấp nhận id có trong DB.
4. **Bundle CLI.** ✅ Xong 30/11/2026 (brief `acc-pack-bundle`). Package `packages/acc` (`@phamthanhthien/acc`, thư mục này là gói phát hành; `@acc/cli` vẫn là package của workspace). `scripts/build.mjs` dùng `esbuild` gộp `@acc/cli`, `core`, `db`, `mcp`, `hooks-runtime` và năm adapter vào `dist/` (ESM, tách chunk). Mọi package bên thứ ba (`drizzle-orm`, `yaml`, `sqlite-vec`, `@huggingface/transformers`, `@modelcontextprotocol/sdk`, `zod`, `diff`) giữ làm dependency; script build dừng nếu bundle import thêm gói không khai báo. `pack/` được sinh lúc build/`prepack` (không commit bản thứ hai của `registry/`): `acc.config.yaml`, `registry/` và `pack/hot/*.ts` (nguồn shim, `bundleHook()` đọc từ đây). `dist/acc-hook.mjs` là shim dựng sẵn, `dist/resync.js` là script re-sync của hook.
5. **Chuẩn hoá `package.json`.** ✅ Xong cùng brief: `name`, `bin`, `files` (`bin`, `dist`, `pack`), `engines.node >= 22.16.0`, `publishConfig.registry`, `version 0.1.0`. `bin/acc.js` kiểm tra Node trước khi nạp bundle. `acc init` chạy từ gói mà không có clone ghi `accPath` là `pack/`. `sqlite-vec` được tìm từ chính gói đã cài (`nativeRequire`). Chưa publish.
6. **Dashboard.** ✅ Xong 30/11/2026 (brief `acc-pack-dashboard`). `acc dashboard [--port 3456] [--no-open]` (mặc định 3456 như `next dev`, không tự đổi cổng khi bị chiếm) chạy `dashboard/apps/web/server.js` của gói, bind `127.0.0.1`, đặt `ACC_ROOT` từ `resolveAccRoot`, rồi mở trình duyệt. Q4: một gói duy nhất. Standalone chạy được với `cacheComponents` và `partialPrefetching`; `packages/acc/scripts/build.mjs --web` (chạy trong `prepack`) build `apps/web` với `NEXT_PRIVATE_STANDALONE=1` và chép `server.js`, `.next` và `.next/static` vào `dashboard/` (không chép `node_modules`). `next`, `react`, `react-dom` là dependency của gói nên `sqlite-vec` và `next` được tìm từ `node_modules` của bản cài. Tarball khoảng 2.8 MB, 12.5 MB sau khi giải nén. `output: 'standalone'` chưa ghi vào `apps/web/next.config.ts` (sửa file đó làm `next dev` đang chạy tự khởi động lại); thêm dòng đó khi tiện thì biến môi trường là thừa.
7. **Kiểm tra bản đóng gói.** `npm pack`, cài vào thư mục sạch, chạy `init`, `sync`, `hooks install`, `sessions`, `dashboard`. Thêm vào CI (macOS, Windows), có test đường dẫn chứa dấu cách. Có chế độ ghi đè registry (`--registry <đường-dẫn>`) để vẫn sửa registry trực tiếp khi phát triển.
8. **Phát hành.** Dùng `acc release` để tăng version; job publish khi có tag, token trong secret của CI.
9. **Tài liệu cho team.** README: cấu hình `.npmrc` (`@phamthanhthien:registry=https://npm.pkg.github.com` và token GitHub có `read:packages`), rồi `npx @phamthanhthien/acc init`, `npx @phamthanhthien/acc sync .`, `npx @phamthanhthien/acc hooks install`. Sau khi nâng cấp phải chạy lại `hooks install`; `acc doctor` cảnh báo khi shim cũ.

## Thứ tự và ước lượng

Thứ tự: 1 → 2 → 3 → 4 → 5 → 7 → 6 → 8 → 9.

Khoảng 4–5 ngày cho CLI, thêm 1–2 ngày cho dashboard nếu bước 1 cho kết quả tốt. Chưa đo.

## Đánh đổi của Q2 (registry trong package)

- Mỗi lần sửa rule phải release package. Với team nhỏ thì chấp nhận được.
- Registry luôn khớp phiên bản CLI, không cần `acc registry pull`, không có xung đột khi pull.

## Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Bước 2 đụng `engine.ts` và nhiều test dùng `findAccRoot` | Đổi qua một hàm resolve duy nhất, giữ hành vi cũ làm bước cuối |
| Next standalone không chạy với `cacheComponents` | Thử ở bước 1, nếu lỗi thì dashboard vẫn chạy từ source |
| Nguồn `src/hot` không có trong bản bundle | Nhúng thành chuỗi lúc build, test bằng `npm pack` ở bước 7 |
| Token GitHub Packages của từng máy | README hướng dẫn `.npmrc`; không đặt token trong repo |

## Không làm

- Phân phối dashboard bằng Docker.
- Tự cập nhật CLI.
- Đồng bộ dữ liệu giữa các máy (Phase 2).
