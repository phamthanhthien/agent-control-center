# Mục lục repo trên ACC

Owner (04/12 00:49): "làm mục lục luôn".

## 0. Tóm tắt

ACC giữ một mục lục các repo đã đăng ký. Mục lục không chứa mã nguồn và không copy database của CodeGraph. Mỗi dòng cho biết repo nào, repo nằm ở đâu, và index CodeGraph của repo đó ở đâu.

Agent gọi tool `find_repo` để lấy `projectPath`, rồi gọi tool CodeGraph sẵn có (`codegraph_search`, `codegraph_explore`, `codegraph_node`) với `projectPath` đó.

## 1. Quyết định

- Không chuyển file index CodeGraph về `~/.acc`.
- Không tạo `find_function`. CodeGraph đã tìm symbol, và mọi tool CodeGraph đã nhận `projectPath`.
- Không tạo `find_services`. "Service" chưa phải một loại node. Node `route` đang lẫn trang web, API và GraphQL.
- Không tạo skill trong bản này. Skill chỉ hướng dẫn thứ tự dùng tool, và chưa thay được tool.
- Không thêm bảng mới. Nguồn của mục lục là bảng `workspaces` trong `acc.db`.
- Thêm một tool MCP của ACC: `find_repo`.
- Không làm trang web cho mục lục trong bản này.

## 2. Hiện trạng (04/12)

Workspace đã đăng ký:

| id | path |
| --- | --- |
| agent-control-center | /Users/me/Personal/agent-control-center |
| example-repo | /Users/me/Development/example-corp/example-repo |
| example-repo | /Users/me/Development/example-corp/example-repo |
| example-repo | /Users/me/Development/example-corp/example-repo |
| family-expense | /Users/me/Development/example-corp/example/family-expense |

Cả 5 repo có thư mục `.codegraph` thật ở gốc repo, không phải symlink, và bên trong có `codegraph.db`. Không repo nào có `<repo>/.acc/codegraph`.

Registry `registry/tools/codegraph.yaml` dự kiến `data: { path: .acc/codegraph, link: .codegraph }`. Mục lục phải nhận cả hai chỗ, không di chuyển file.

CodeGraph MCP: `projectPath` là đường dẫn project. CodeGraph dùng index `.codegraph` gần nhất tại path đó hoặc phía trên.

ACC MCP hiện có `get_rules`, `search`, `memory_search`, `acc_search_tool`, `acc_call_tool`, và các tool khác. Chưa có tool liệt kê repo kèm vị trí index CodeGraph.

## 3. Một dòng mục lục

Tính khi đọc. Không lưu bản sao.

- `id`: `workspaces.id`
- `path`: `workspaces.path`
- `disabled`: true khi `workspaces.disabled_at` khác null
- `codegraph.status`:
  - `present`: tìm thấy file `codegraph.db`
  - `missing`: repo còn trên đĩa nhưng không có `codegraph.db`
  - `repo-missing`: path đã đăng ký không còn trên đĩa
- `codegraph.indexPath`: đường dẫn tuyệt đối tới file `codegraph.db`, hoặc null
- `codegraph.projectPath`: path của workspace, để truyền vào `projectPath` của CodeGraph. Null khi `repo-missing`.

Thứ tự tìm index, không follow ra ngoài workspace:

1. `<path>/.codegraph/codegraph.db` (kể cả khi `.codegraph` là symlink)
2. `<path>/.acc/codegraph/codegraph.db`

Không mở database CodeGraph. Không đếm node hay edge. Không đọc source.

Workspace bị disable vẫn có trong danh sách, với `disabled: true`.

## 4. Tool `find_repo`

Đăng ký trong MCP server của ACC, cùng chỗ các tool hiện có.

Input:

- `query` (optional string): lọc theo `id`, không phân biệt hoa thường, khớp một phần. Bỏ trống thì trả mọi workspace đã đăng ký.

Output JSON:

```json
{
  "repos": [
    {
      "id": "example-repo",
      "path": "/Users/me/Development/example-corp/example-repo",
      "disabled": false,
      "codegraph": {
        "status": "present",
        "indexPath": "/Users/me/Development/example-corp/example-repo/.codegraph/codegraph.db",
        "projectPath": "/Users/me/Development/example-corp/example-repo"
      }
    }
  ]
}
```

Mô tả tool nói rõ: tool này chỉ trả mục lục repo và vị trí index. Muốn tìm hàm thì gọi CodeGraph với `projectPath` lấy từ đây.

Thứ tự: theo `id`.

Nếu `acc.db` chưa có hoặc chưa có workspace: `{ "repos": [] }`.

## 5. Không làm

- Không copy hay gộp các file `codegraph.db`.
- Không thêm `find_function`, `find_services`, hay skill.
- Không thêm trang web.
- Không vẽ Archify trong brief này. Phần Archify thuộc brief Spec Kit đang chạy.
- Không sửa file trong repo người dùng, kể cả `.codegraph/`.
- Không ghi `~/.acc/acc.db` thật từ test.
- Không merge, không push.

## 6. Nghiệm thu

1. `find_repo` không có `query` trả mọi workspace trong bảng `workspaces` của `ACC_HOME` đang dùng.
2. `query` lọc theo một phần của `id`.
3. Repo có `<path>/.codegraph/codegraph.db` thì `status` là `present` và `indexPath` trỏ đúng file đó.
4. Repo có trên đĩa nhưng không có index thì `status` là `missing`, `indexPath` là null.
5. Path đã đăng ký nhưng thư mục không còn thì `status` là `repo-missing`.
6. Workspace có `disabled_at` thì `disabled` là true, vẫn xuất hiện.
7. Tool không mở `codegraph.db` và không trả danh sách symbol.
8. Test dùng `ACC_HOME` tạm.
9. lint, typecheck, test liên quan pass.
