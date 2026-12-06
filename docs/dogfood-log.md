# Nhật ký dogfood (spec-phase1 §16.3)

Mỗi dòng: ngày, repo, tool, chuyện gì, mức khó chịu 1–3 (3 là nặng nhất). Phần "Số đo" ở dưới do ACC đọc từ `~/.acc/acc.db`, không cần anh ghi tay.

## Ghi tay

| Ngày | Repo | Tool | Chuyện gì | Mức |
|---|---|---|---|---|
| | | | | |

## Số đo ngày 06/12/2026 (đọc `~/.acc/acc.db` ở chế độ chỉ đọc)

Dữ liệu từ 27/11 đến 06/12: 210 phiên (Cursor 52, Kiro 158), 126.188 sự kiện (toàn bộ DB), 5 workspace và một nhóm phiên chưa gán.

| Chỉ số §16.4 | Ngưỡng | Số đo | Kết quả |
|---|---|---|---|
| Phiên ghi được / phiên đã mở | ≥ 90% | Chưa đo được: cần đếm tay 3 ngày. Trong DB, 182 trên 210 phiên có ít nhất một lượt (Cursor 48/52, Kiro 134/158). | Chờ anh đếm |
| p95 thời gian hook | < 50 ms | `hook_health`: 81% sự kiện nằm trong nhóm có p95 dưới 50 ms (23.387 trên 28.714). Nhóm lớn nhất vượt ngưỡng là Kiro `PostToolUse`: p95 60 ms, 4.407 sự kiện. Cao nhất: Cursor `sessionStart` 181 ms (3 sự kiện), Cursor `afterAgentThought` 96 ms. | Chưa đạt ở Kiro `PostToolUse` |
| Hành động agent bị chặn hoặc chậm thấy rõ do ACC | 0 | Không đo được từ DB. | Chờ anh |
| Secret/prompt trong DB | 0 | Không có dòng nào của `agent_events.meta_json` chứa `ghp_`, `password=`, `AKIA` hay `Bearer `. Mẫu `sk-` khớp 19 dòng, phần lớn là chữ như `task-`; chưa xem từng dòng. `acc db export` chưa chạy. | Gần đạt, còn xem 19 dòng |
| Hook của anh bị mất sau `acc sync` / `acc hooks install` | 0 | Không đo được từ DB. | Chờ anh |
| Số lần mở Agent sessions/Workflow mỗi tuần | ≥ 3 | ACC không ghi lượt xem trang. | Chờ anh |

Ghi chú: `hook_health` lưu p95 của từng lô, không phải p95 của mọi sự kiện, nên số trên là ước lượng. Ngưỡng 50 ms ở M1 đã ghi "xem lại ở M8"; trên máy này nền `node -e 0` đã khoảng 40 ms.
