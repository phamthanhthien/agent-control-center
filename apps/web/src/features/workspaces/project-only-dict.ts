/**
 * Copy of project-only mode: the switch in the workspace header, the dialog that previews the change, and the badges.
 * `{name}` is replaced with a real value (same scheme as the confirm dialogs, see `fillConfirm`).
 */
export const PROJECT_ONLY_DICT = {
  'po.title': { en: 'Project-only mode', vi: 'Chế độ chỉ dùng project' },
  'po.hint': {
    en: 'Agents in this repo get only its own rules, skills and memory, without your global ones.',
    vi: 'Agent trong repo này chỉ nhận rule, skill và memory của chính project, không nhận bản global của bạn.',
  },
  'po.switch': { en: 'Project-only mode', vi: 'Chế độ chỉ dùng project' },
  'po.on': { en: 'On', vi: 'Bật' },
  'po.off': { en: 'Off', vi: 'Tắt' },
  'po.badge': { en: 'project-only', vi: 'chỉ project' },
  'po.badge.tip': {
    en: 'Project-only mode is on: global rules, skills and memories stay out of this repo.',
    vi: 'Đang bật chế độ chỉ dùng project: rule, skill và memory global không vào repo này.',
  },
  'po.keep': { en: 'Keep these global items', vi: 'Giữ lại các mục global này' },
  'po.keep.n': { en: 'Keep these global items ({n})', vi: 'Giữ lại các mục global này ({n})' },
  'po.keep.hint': {
    en: 'Global items you pick stay available here, for example your commit rules.',
    vi: 'Các mục global bạn chọn vẫn dùng được ở đây, ví dụ rule về commit.',
  },
  'po.keep.none': { en: 'There is no global rule, skill or prompt to keep.', vi: 'Không có rule, skill hay prompt global nào để giữ.' },
  'po.keep.search': { en: 'Filter the list', vi: 'Lọc danh sách' },
  'po.kind.rule': { en: 'Rules', vi: 'Rule' },
  'po.kind.skill': { en: 'Skills', vi: 'Skill' },
  'po.kind.prompt': { en: 'Prompts', vi: 'Prompt' },
  'po.kind.memory': { en: 'Pinned global memories', vi: 'Memory global đã ghim' },
  'po.dlg.on': { en: 'Turn on project-only mode for {id}', vi: 'Bật chế độ chỉ dùng project cho {id}' },
  'po.dlg.off': { en: 'Turn off project-only mode for {id}', vi: 'Tắt chế độ chỉ dùng project cho {id}' },
  'po.dlg.edit': { en: 'Change the kept global items of {id}', vi: 'Đổi các mục global được giữ của {id}' },
  'po.dlg.sub': {
    en: 'Nothing changes until you confirm. The sync below shows what each agent would lose or get back.',
    vi: 'Chưa có gì thay đổi cho đến khi bạn xác nhận. Bản sync bên dưới cho thấy mỗi agent sẽ mất hoặc nhận lại gì.',
  },
  'po.dlg.loading': { en: 'Planning the sync…', vi: 'Đang lập kế hoạch sync…' },
  'po.dlg.tokens': { en: 'Context per agent (estimated tokens)', vi: 'Context mỗi agent (token ước tính)' },
  'po.dlg.files': { en: 'Files the sync changes', vi: 'File mà sync sẽ đổi' },
  'po.dlg.nofiles': { en: 'No file changes.', vi: 'Không có file nào đổi.' },
  'po.dlg.agent.acc': { en: 'Shared .acc folder', vi: 'Thư mục .acc dùng chung' },
  'po.dlg.change.remove': { en: 'removed', vi: 'xoá' },
  'po.dlg.change.add': { en: 'added', vi: 'thêm' },
  'po.dlg.change.clean': { en: 'cleaned', vi: 'gỡ phần của ACC' },
  'po.dlg.change.kept-modified': { en: 'kept (edited by hand)', vi: 'giữ (đã sửa tay)' },
  'po.dlg.note': {
    en: 'Only files ACC wrote and nobody edited are removed. Your own files are never renamed or moved. Turning the mode off writes the same files back.',
    vi: 'Chỉ xoá file do ACC ghi và chưa ai sửa. File của bạn không bao giờ bị đổi tên hay di chuyển. Tắt chế độ này sẽ ghi lại đúng các file cũ.',
  },
  'po.dlg.cli': { en: 'Same from the terminal', vi: 'Làm bằng terminal' },
  'po.dlg.cancel': { en: 'Cancel', vi: 'Huỷ' },
  'po.dlg.confirm.on': { en: 'Turn on and sync', vi: 'Bật và sync' },
  'po.dlg.confirm.off': { en: 'Turn off and sync', vi: 'Tắt và sync' },
  'po.dlg.confirm.edit': { en: 'Save and sync', vi: 'Lưu và sync' },
  'po.dlg.applying': { en: 'Syncing…', vi: 'Đang sync…' },
  'po.dlg.error': { en: 'Could not do that: {message}', vi: 'Không làm được: {message}' },
  'po.row.hidden': { en: 'Hidden: project-only', vi: 'Ẩn: chỉ project' },
  'po.row.kept': { en: 'Kept global item', vi: 'Mục global được giữ' },
} as const;

export type ProjectOnlyKey = keyof typeof PROJECT_ONLY_DICT;
