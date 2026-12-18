---
title: Tổng quan tài liệu
order: 0
icon: home
summary: Mục lục tài liệu tính năng của ACC và cách đọc.
---

# Tài liệu tính năng ACC

ACC là CLI, MCP server và dashboard chạy trên máy của bạn. Nó cho mọi AI coding agent (Cursor, Kiro, Claude Code, Codex) cùng một bộ rule, trí nhớ và ngữ cảnh trong mọi repo. Bộ tài liệu này liệt kê từng tính năng đang có trong mã nguồn, cho chủ dự án và nhóm frontend.

Các file nằm trong `docs/features/vi/` (tiếng Việt) và `docs/features/en/` (tiếng Anh) của repo. Trang này (`/docs`) đọc chính các file đó, nên sửa file markdown là sửa tài liệu.

## Mục lục

| Trang | Nội dung |
| --- | --- |
| [Cài đặt và thiết lập](./install.md) | Yêu cầu, `acc init`, `acc sync`, cài ở mức người dùng, thư mục `.acc/`, mở dashboard |
| [Lần đầu setup](./first-setup.md) | Thứ tự setup trên máy đã có lịch sử chat: đăng ký repo, nhập phiên cũ, nhập memory, cài hook |
| [Workspace và mục lục repo](./workspaces.md) | Đăng ký repo, các tab của trang repo, drift, tắt hoặc xoá workspace |
| [Phiên làm việc](./sessions.md) | Overview, danh sách phiên, timeline, mạch việc, mức dùng và thống kê, tìm kiếm, bảng lệnh |
| [Hook và ingest](./hooks.md) | Hook của từng công cụ AI (Cursor, Kiro, Claude Code, Codex), nạp và dọn dữ liệu |
| [Agent và chat ACP](./agents.md) | Trang Agents, `acc run`, duyệt hành động qua ACP |
| [Bàn giao phiên](./handoff.md) | `resume_context`, `save_handoff`, `acc handoff` |
| [Trí nhớ dài hạn](./memory.md) | Rút trích, duyệt, nạp vào phiên mới, tìm kiếm, đồ thị, promote |
| [Thư viện](./library.md) | Rule, skill, prompt, agent, công cụ, MCP, hook, kiến trúc, phiên bản |
| [Spec Kit](./speckit.md) | Preset, extension, trang spec, flow 7 bước, gán agent |
| [Cài đặt](./settings.md) | Mọi trang trong `/settings` |
| [Tham chiếu CLI](./cli.md) | Mọi lệnh `acc`, cờ, biến môi trường |
| [MCP](./mcp.md) | Mọi tool, resource và prompt của MCP server |
| [Đóng gói và cài trên máy khác](./packaging.md) | Gói `@ptthien/acc`, cài, nâng cấp, phát hành |
| [Riêng tư và dữ liệu trên đĩa](./privacy.md) | Thư mục `~/.acc`, công tắc nội dung, che secret, sao lưu |
| [Khắc phục sự cố](./troubleshooting.md) | `acc doctor`, drift, hook không chạy, lỗi thường gặp |

## Tìm theo màn hình

| Mở | Đọc |
| --- | --- |
| [Overview](/) | [Phiên làm việc](./sessions.md) |
| [Sessions](/sessions) và [Threads](/threads) | [Phiên làm việc](./sessions.md), [Bàn giao phiên](./handoff.md) |
| [Insights](/insights) | [Phiên làm việc](./sessions.md) |
| [Workspaces](/workspaces) | [Workspace và mục lục repo](./workspaces.md) |
| [Memory](/memory) | [Trí nhớ dài hạn](./memory.md) |
| [Library](/library/rules) | [Thư viện](./library.md), [Spec Kit](./speckit.md) |
| [Settings](/settings/health) | [Cài đặt](./settings.md) |
| [Search](/search) | [Phiên làm việc](./sessions.md) |
| [Agents](/console) | [Agent và chat ACP](./agents.md) |

## Cách đọc một tính năng

Mỗi tính năng là một mục `##` với một đoạn mô tả và bốn dòng:

- **Mở ở đâu:** route của dashboard và đường vào trong menu.
- **CLI / MCP:** lệnh hoặc tool tương đương.
- **Cài đặt:** công tắc, khoá config hoặc biến môi trường ảnh hưởng đến nó.
- **Giới hạn:** giới hạn thật lấy từ mã nguồn.

Mục `## Chưa có` ở cuối trang gom những thứ spec nói tới nhưng mã chưa làm. Đừng coi chúng là tính năng.

## Giữ tài liệu đúng

Một test (`apps/dashboard/src/features/docs/lib/docs-coverage.test.ts`) đọc mã nguồn và báo lỗi khi một lệnh CLI hoặc một MCP tool tồn tại trong mã mà `cli.md` hoặc `mcp.md` không nhắc tới. Khi thêm lệnh hoặc tool, thêm luôn vào hai file đó. Test cũng kiểm tra mọi link trong tài liệu trỏ tới file hoặc route có thật.
