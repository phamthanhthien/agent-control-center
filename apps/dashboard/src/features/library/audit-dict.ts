/**
 * Copy of the rules audit view: the Audit tab of Library > Rules and the Audit section of a rule page. `{name}` is replaced
 * with a real value (same scheme as the confirm dialogs, see `fillConfirm`).
 */
export const AUDIT_DICT = {
  'au.tab.rules': { en: 'Rules', vi: 'Rules' },
  'au.tab.audit': { en: 'Audit', vi: 'Audit' },
  'au.tabs': { en: 'Rules views', vi: 'Các chế độ xem rules' },
  'au.title': { en: 'Rules audit', vi: 'Kiểm tra rules' },
  'au.sub': {
    en: 'Each statement of a rule gets a verdict: the repo already checks it, a check could hold it, or it stays prose. ACC suggests the check and never edits your lint, type or test files.',
    vi: 'Mỗi câu của rule được gán một kết luận: repo đã kiểm tra, có thể giữ bằng một công cụ kiểm tra, hoặc giữ nguyên dạng văn bản. ACC chỉ gợi ý cách kiểm tra, không bao giờ sửa file lint, kiểu hay test của bạn.',
  },
  'au.rule.title': { en: 'Audit', vi: 'Audit' },
  'au.rule.sub': {
    en: 'The statements of this rule and what the repo says about each one.',
    vi: 'Các câu của rule này và repo cho biết gì về từng câu.',
  },
  'au.workspace': { en: 'Check against', vi: 'Kiểm tra với' },
  'au.global': { en: 'Registry and library rules (no repo facts)', vi: 'Rules registry và thư viện (không có dữ kiện repo)' },
  'au.resolve': { en: 'Run ESLint to read its config (runs repo code)', vi: 'Chạy ESLint để đọc cấu hình (thực thi mã trong kho)' },
  'au.run': { en: 'Run audit', vi: 'Chạy kiểm tra' },
  'au.rerun': { en: 'Run again', vi: 'Chạy lại' },
  'au.running': { en: 'Running…', vi: 'Đang chạy…' },
  'au.checked': { en: 'Checked {when}', vi: 'Đã kiểm tra {when}' },
  'au.never': { en: 'No audit has run for this view yet.', vi: 'Chưa có lần kiểm tra nào cho chế độ xem này.' },
  'au.cli': { en: 'Same as', vi: 'Tương đương' },
  'au.nodb': {
    en: 'ACC has no database yet, so findings cannot be stored. Run acc init first.',
    vi: 'ACC chưa có database nên chưa lưu được kết quả. Hãy chạy acc init trước.',
  },
  'au.empty.title': { en: 'No findings yet', vi: 'Chưa có kết quả' },
  'au.empty.text': {
    en: 'Run the audit to see each statement of the rules this view covers.',
    vi: 'Chạy kiểm tra để xem từng câu của các rule mà chế độ xem này bao gồm.',
  },
  'au.fail': { en: '{message}', vi: '{message}' },

  'au.verdict.enforced': { en: 'Enforced', vi: 'Đã được kiểm tra' },
  'au.verdict.enforceable': { en: 'Enforceable', vi: 'Có thể kiểm tra' },
  'au.verdict.partly': { en: 'Partly', vi: 'Một phần' },
  'au.verdict.prose': { en: 'Prose', vi: 'Văn bản' },
  'au.verdict.conflict': { en: 'Conflict', vi: 'Mâu thuẫn' },
  'au.verdict.enforced.h': {
    en: 'The repo already checks it: the prose can go or be shortened.',
    vi: 'Repo đã kiểm tra rồi: có thể bỏ hoặc rút gọn đoạn văn.',
  },
  'au.verdict.enforceable.h': { en: 'A check can hold it: see the suggestion.', vi: 'Có thể giữ bằng một công cụ kiểm tra: xem gợi ý.' },
  'au.verdict.partly.h': { en: 'A check covers part of it; the rest stays prose.', vi: 'Một công cụ kiểm tra phủ một phần; phần còn lại vẫn là văn bản.' },
  'au.verdict.prose.h': {
    en: 'Judgment, style or process that a tool cannot check.',
    vi: 'Phán đoán, phong cách hay quy trình mà công cụ không kiểm tra được.',
  },
  'au.verdict.conflict.h': { en: 'The repo config contradicts this statement.', vi: 'Cấu hình repo mâu thuẫn với câu này.' },
  'au.filter.all': { en: 'All', vi: 'Tất cả' },
  'au.filter.label': { en: 'Filter by verdict', vi: 'Lọc theo kết luận' },
  'au.sum.tokens': {
    en: 'Enforced statements still cost about {n} tokens in every session.',
    vi: 'Các câu đã được kiểm tra vẫn tốn khoảng {n} token ở mỗi phiên.',
  },

  'au.corrected': { en: '{n} in 30 days', vi: '{n} lần trong 30 ngày' },
  'au.none': { en: 'No check found', vi: 'Chưa có cách kiểm tra' },
  'au.status.accepted': { en: 'Accepted', vi: 'Đã nhận' },
  'au.status.done': { en: 'Done', vi: 'Xong' },
  'au.status.dismissed': { en: 'Dismissed', vi: 'Đã bỏ qua' },
  'au.dismissed.show': { en: 'Show dismissed ({n})', vi: 'Hiện mục đã bỏ qua ({n})' },
  'au.dismissed.hide': { en: 'Hide dismissed', vi: 'Ẩn mục đã bỏ qua' },
  'au.open': { en: 'Show details', vi: 'Xem chi tiết' },
  'au.close': { en: 'Hide details', vi: 'Ẩn chi tiết' },
  'au.suggest.kind': { en: 'Suggested check ({kind})', vi: 'Cách kiểm tra gợi ý ({kind})' },
  'au.file': { en: 'File to change', vi: 'File cần sửa' },
  'au.snippet': { en: 'Snippet to add', vi: 'Đoạn cần thêm' },
  'au.verify': { en: 'Verify with', vi: 'Xác nhận bằng' },
  'au.needs': { en: 'Needs', vi: 'Cần cài' },
  'au.basis': { en: 'Why', vi: 'Lý do' },
  'au.confidence': { en: 'Confidence {n}%', vi: 'Độ tin cậy {n}%' },

  'au.act.dismiss': { en: 'Dismiss', vi: 'Bỏ qua' },
  'au.act.agent': { en: 'Hand to agent', vi: 'Giao cho agent' },
  'au.act.demand': { en: 'Load on demand', vi: 'Nạp khi cần' },
  'au.act.shorten': { en: 'Shorten rule', vi: 'Rút gọn rule' },
  'au.act.cancel': { en: 'Cancel', vi: 'Hủy' },
  'au.dlg.cli': { en: 'Terminal equivalent', vi: 'Lệnh tương đương' },

  'au.dismiss.title': { en: 'Dismiss this finding?', vi: 'Bỏ qua kết quả này?' },
  'au.dismiss.body': {
    en: 'It stays hidden while the statement and the repo facts do not change.',
    vi: 'Kết quả sẽ ẩn cho đến khi câu rule hoặc dữ kiện repo thay đổi.',
  },
  'au.dismiss.ok': { en: 'Dismiss', vi: 'Bỏ qua' },
  'au.dismissed': { en: 'Dismissed {id}.', vi: 'Đã bỏ qua {id}.' },

  'au.agent.title': { en: 'Hand this to an agent', vi: 'Giao việc này cho agent' },
  'au.agent.body': {
    en: 'Starts a session in a new worktree of {workspace}. The agent asks for approval before it changes a file.',
    vi: 'Bắt đầu một phiên trong worktree mới của {workspace}. Agent sẽ xin phép trước khi sửa file.',
  },
  'au.agent.pick': { en: 'Agent', vi: 'Agent' },
  'au.agent.prompt': { en: 'Prompt', vi: 'Prompt' },
  'au.agent.none': {
    en: 'No agent is ready to start. Set one up on the Agents page.',
    vi: 'Chưa có agent nào sẵn sàng. Hãy cài đặt một agent ở trang Agents.',
  },
  'au.agent.start': { en: 'Start session', vi: 'Bắt đầu phiên' },
  'au.agent.starting': { en: 'Starting…', vi: 'Đang bắt đầu…' },

  'au.demand.title': { en: 'Load {rule} on demand?', vi: 'Nạp {rule} khi cần?' },
  'au.demand.body': {
    en: 'The repo enforces every statement of this rule, so agents can fetch it when they need it instead of reading it in every session. ACC syncs {workspace} afterwards.',
    vi: 'Repo đã kiểm tra mọi câu của rule này nên agent có thể lấy khi cần thay vì đọc ở mỗi phiên. Sau đó ACC sẽ sync {workspace}.',
  },
  'au.demand.ok': { en: 'Load on demand', vi: 'Nạp khi cần' },

  'au.shorten.title': { en: 'Shorten {rule}?', vi: 'Rút gọn {rule}?' },
  'au.shorten.body': {
    en: 'Removes this statement from the project rule file. Run acc sync afterwards so the repos get the shorter rule.',
    vi: 'Xóa câu này khỏi file project rule. Hãy chạy acc sync sau đó để các repo nhận rule ngắn hơn.',
  },
  'au.shorten.file': { en: 'File {path}, from line {line}', vi: 'File {path}, từ dòng {line}' },
  'au.shorten.loading': { en: 'Reading the file…', vi: 'Đang đọc file…' },
  'au.shorten.ok': { en: 'Remove the statement', vi: 'Xóa câu này' },
  'au.shorten.done': {
    en: 'Removed the statement from {path}. Run acc sync to deliver it.',
    vi: 'Đã xóa câu khỏi {path}. Hãy chạy acc sync để đưa vào các repo.',
  },
  'au.shorten.cli': { en: 'Edit the file by hand, then run acc sync', vi: 'Sửa file bằng tay, rồi chạy acc sync' },

  'au.corr.title': { en: 'Corrections', vi: 'Các lần sửa' },
  'au.corr.sub': {
    en: 'Where a person told an agent it broke a rule, newest first.',
    vi: 'Những lần người dùng báo agent đã làm sai rule, mới nhất trước.',
  },
  'au.corr.empty': {
    en: 'No corrections yet. Tell an agent /correct when it breaks a rule.',
    vi: 'Chưa có lần sửa nào. Hãy gõ /correct với agent khi nó làm sai rule.',
  },
  'au.corr.wrong': { en: 'Wrong', vi: 'Sai' },
  'au.corr.right': { en: 'Right', vi: 'Đúng' },
  'au.corr.session': { en: 'Open session', vi: 'Mở phiên' },
  'au.corr.method.tool': { en: 'tool', vi: 'tool' },
  'au.corr.method.prompt': { en: 'prompt', vi: 'prompt' },
  'au.corr.method.detected': { en: 'detected', vi: 'phát hiện' },
  'au.corr.norule': { en: '(no rule matched)', vi: '(chưa khớp rule nào)' },
  'au.corr.count': { en: '{rule}: {n}', vi: '{rule}: {n}' },
} satisfies Record<string, { en: string; vi: string }>;

export type AuditKey = keyof typeof AUDIT_DICT;
