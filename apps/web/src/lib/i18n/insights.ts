import type { Dict } from './use-i18n';

/* Copy of the Insights page (/insights). Every key has English and Vietnamese. */
export const I: Dict = {
  'i.title': { en: 'Usage and insights', vi: 'Mức dùng và thống kê' },
  'i.sub': {
    en: 'Where agent time and tokens go, from the sessions ACC recorded on this machine. Tokens appear only for tools that report them; nothing is estimated.',
    vi: 'Thời gian và token của agent đi đâu, tính từ các phiên ACC đã ghi trên máy này. Token chỉ hiện với công cụ có báo; không có số nào được ước lượng.',
  },
  'i.range': { en: 'Date range', vi: 'Khoảng ngày' },
  'i.r.today': { en: 'Today', vi: 'Hôm nay' },
  'i.r.7': { en: '7 days', vi: '7 ngày' },
  'i.r.30': { en: '30 days', vi: '30 ngày' },
  'i.r.90': { en: '90 days', vi: '90 ngày' },
  'i.r.from': { en: 'From', vi: 'Từ' },
  'i.r.to': { en: 'To', vi: 'Đến' },
  'i.r.apply': { en: 'Apply', vi: 'Áp dụng' },
  'i.r.bad': { en: 'Pick two days; the range is at most one year.', vi: 'Chọn hai ngày; khoảng tối đa một năm.' },
  'i.refresh': { en: 'Refresh', vi: 'Làm mới' },
  'i.csv': { en: 'CSV', vi: 'CSV' },
  'i.csv.label': { en: 'Download {t} as CSV', vi: 'Tải {t} dạng CSV' },
  'i.nr': { en: 'not reported', vi: 'không báo' },
  'i.nr.tip': {
    en: 'This tool did not send token counts for this range. It is not zero.',
    vi: 'Công cụ này không gửi số token trong khoảng này. Đây không phải số 0.',
  },

  'i.k.sessions': { en: 'Sessions', vi: 'Phiên' },
  'i.k.turns': { en: 'Turns', vi: 'Lượt' },
  'i.k.tools': { en: 'Tool calls', vi: 'Lần gọi tool' },
  'i.k.fail': { en: '{x} failed', vi: '{x} lỗi' },
  'i.k.edits': { en: 'File edits', vi: 'Lần sửa file' },
  'i.k.tokens': { en: 'Tokens', vi: 'Token' },
  'i.k.tokens.sub': { en: '{i} in · {o} out · {c} cached', vi: '{i} vào · {o} ra · {c} cache' },
  'i.k.tokens.none': { en: 'No tool reported tokens in this range', vi: 'Không công cụ nào báo token trong khoảng này' },

  'i.empty.t': { en: 'No sessions in this range', vi: 'Không có phiên nào trong khoảng này' },
  'i.empty.d': {
    en: 'Pick a wider range, or run an agent with hooks installed. Imported chat history counts too: <code class="mono">acc sessions import</code>.',
    vi: 'Chọn khoảng rộng hơn, hoặc chạy agent đã cài hooks. Lịch sử chat đã nhập cũng được tính: <code class="mono">acc sessions import</code>.',
  },

  'i.byday': { en: 'By day', vi: 'Theo ngày' },
  'i.byday.hint': { en: 'Turns per day. Hover a bar for the day and its tokens.', vi: 'Số lượt mỗi ngày. Rê chuột lên cột để xem ngày và token.' },
  'i.byagent': { en: 'By agent', vi: 'Theo agent' },
  'i.byagent.hint': {
    en: 'Tools that are switched off are not listed; the totals above still count their sessions.',
    vi: 'Công cụ đang tắt không được liệt kê; tổng ở trên vẫn tính phiên của chúng.',
  },
  'i.byrepo': { en: 'By repo', vi: 'Theo repo' },
  'i.tools': { en: 'Top tools', vi: 'Tool dùng nhiều' },
  'i.slow': { en: 'Slowest tools', vi: 'Tool chậm nhất' },
  'i.slow.hint': { en: 'Average time of calls that reported a duration.', vi: 'Thời gian trung bình của các lần gọi có báo thời lượng.' },
  'i.files': { en: 'Most-edited files', vi: 'File sửa nhiều nhất' },

  'i.c.agent': { en: 'Agent', vi: 'Agent' },
  'i.c.repo': { en: 'Repo', vi: 'Repo' },
  'i.c.day': { en: 'Day', vi: 'Ngày' },
  'i.c.sessions': { en: 'Sessions', vi: 'Phiên' },
  'i.c.turns': { en: 'Turns', vi: 'Lượt' },
  'i.c.calls': { en: 'Tool calls', vi: 'Gọi tool' },
  'i.c.fail': { en: 'Failure rate', vi: 'Tỉ lệ lỗi' },
  'i.c.edits': { en: 'Edits', vi: 'Sửa' },
  'i.c.tokens': { en: 'Tokens', vi: 'Token' },
  'i.c.peak': { en: 'Peak context', vi: 'Context cao nhất' },
  'i.c.tool': { en: 'Tool', vi: 'Tool' },
  'i.c.failures': { en: 'Failures', vi: 'Lỗi' },
  'i.c.avg': { en: 'Average', vi: 'Trung bình' },
  'i.c.max': { en: 'Slowest call', vi: 'Lần chậm nhất' },
  'i.c.timed': { en: 'Timed calls', vi: 'Lần có thời lượng' },
  'i.c.path': { en: 'File', vi: 'File' },
  'i.none': { en: 'Nothing recorded in this range.', vi: 'Chưa ghi gì trong khoảng này.' },

  'i.multi': { en: 'Turns per agent in multi-agent sessions', vi: 'Lượt của từng agent trong phiên nhiều agent' },
  'i.multi.none': {
    en: 'No session had more than one agent in this range.',
    vi: 'Không có phiên nào dùng nhiều hơn một agent trong khoảng này.',
  },
  'i.multi.pending': {
    en: 'Turns do not record which agent took them yet, so every session counts as one agent. This fills in once per-agent turns are recorded.',
    vi: 'Lượt chưa ghi agent nào đã thực hiện, nên mỗi phiên tính là một agent. Mục này sẽ có số khi lượt theo từng agent được ghi.',
  },
  'i.multi.sessions': { en: '{n} sessions with more than one agent', vi: '{n} phiên có nhiều hơn một agent' },

  'i.budget': { en: 'Daily token budget', vi: 'Ngân sách token mỗi ngày' },
  'i.budget.hint': {
    en: 'Optional. ACC cannot see a provider plan or quota, so this is a number you choose. The sidebar shows today’s tokens against it. Saved in this browser only.',
    vi: 'Không bắt buộc. ACC không thấy gói hay hạn mức của nhà cung cấp, nên đây là số do anh chọn. Thanh bên hiện token hôm nay so với số này. Chỉ lưu trong trình duyệt này.',
  },
  'i.budget.input': { en: 'Tokens per day', vi: 'Token mỗi ngày' },
  'i.budget.clear': { en: 'Clear', vi: 'Xoá' },
};
