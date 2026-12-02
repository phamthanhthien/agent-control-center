import type { Text } from '@/lib/i18n/use-i18n';

/**
 * Copy of the Add workspace dialog. `{name}` is replaced with a real value and `{name|fallback}` falls back when the value
 * is missing (same scheme as the confirm dialogs, see `fillConfirm` in `@/components/common/confirm`).
 */
export const ADD_DICT = {
  'add.btn': { en: 'Add workspace', vi: 'Thêm workspace' },
  'add.title': { en: 'Add workspace', vi: 'Thêm workspace' },
  'add.sub': {
    en: 'Pick a git repo on this machine. ACC registers it, then writes the rules for it, the same as acc sync does.',
    vi: 'Chọn một git repo trên máy này. ACC đăng ký repo rồi ghi rules vào đó, giống lệnh acc sync.',
  },
  'add.folder': { en: 'Folder', vi: 'Thư mục' },
  'add.path': { en: 'Path', vi: 'Đường dẫn' },
  'add.path.ph': { en: '~/work/my-repo', vi: '~/work/my-repo' },
  'add.go': { en: 'Open', vi: 'Mở' },
  'add.crumbs': { en: 'Folder path', vi: 'Đường dẫn thư mục' },
  'add.up': { en: 'Up one folder', vi: 'Lên một cấp' },
  'add.hidden': { en: 'Show hidden folders', vi: 'Hiện thư mục ẩn' },
  'add.loading': { en: 'Reading the folder…', vi: 'Đang đọc thư mục…' },
  'add.none': { en: 'No sub-folders here.', vi: 'Không có thư mục con.' },
  'add.more': { en: 'Only the first {n} folders are shown. Type the path to go further.', vi: 'Chỉ hiện {n} thư mục đầu tiên. Gõ đường dẫn để đi tiếp.' },
  'add.limit': { en: 'You can browse only inside your home folder.', vi: 'Chỉ duyệt được trong thư mục home của bạn.' },
  'add.tag.repo': { en: 'git repo', vi: 'git repo' },
  'add.tag.reg': { en: 'added', vi: 'đã thêm' },
  'add.pick': { en: 'Will add', vi: 'Sẽ thêm' },
  'add.id': { en: 'Workspace id', vi: 'Workspace id' },
  'add.idHint': { en: 'The name of the repo folder.', vi: 'Tên thư mục của repo.' },
  'add.root': { en: 'Repo root', vi: 'Thư mục gốc repo' },
  'add.inside': { en: 'This folder is inside a repo, so the repo root is used.', vi: 'Thư mục này nằm trong một repo nên dùng thư mục gốc của repo.' },
  'add.opts': { en: 'Options', vi: 'Tuỳ chọn' },
  'add.adapters': { en: 'Adapters', vi: 'Adapter' },
  'add.adapters.h': {
    en: 'Every enabled adapter is written for each repo. They are set for the whole machine, not per repo.',
    vi: 'Mọi adapter đang bật đều được ghi cho từng repo. Chúng được đặt cho cả máy, không đặt riêng từng repo.',
  },
  'add.adapters.link': { en: 'Change in AI tools', vi: 'Đổi trong AI tools' },
  'add.on': { en: 'on', vi: 'bật' },
  'add.off': { en: 'off', vi: 'tắt' },
  'add.tools': { en: 'Tools', vi: 'Công cụ' },
  'add.tools.h': {
    en: 'Installed at the pinned version when first enabled, kept in ~/.acc/tools. You can change this later in the workspace settings.',
    vi: 'Cài đúng phiên bản đã ghim khi bật lần đầu, lưu trong ~/.acc/tools. Có thể đổi sau trong cài đặt workspace.',
  },
  'add.tools.note': { en: 'Tools: {message}', vi: 'Công cụ: {message}' },
  'add.delivery': { en: 'Delivery', vi: 'Delivery' },
  'add.delivery.local': { en: 'local: files stay out of git', vi: 'local: file không vào git' },
  'add.delivery.commit': { en: 'commit: files are meant to be committed', vi: 'commit: file dành để commit' },
  'add.profile': { en: 'Profile', vi: 'Profile' },
  'add.profile.none': { en: 'No profile', vi: 'Không dùng profile' },
  'add.cancel': { en: 'Cancel', vi: 'Huỷ' },
  'add.submit': { en: 'Add and sync', vi: 'Thêm và sync' },
  'add.working': { en: 'Adding and syncing…', vi: 'Đang thêm và sync…' },
  'add.done': { en: 'Done', vi: 'Xong' },
  'add.ok.title': { en: 'Added {id}', vi: 'Đã thêm {id}' },
  'add.ok.body': {
    en: 'Synced: {written} written, {skipped} skipped because git already tracks them, {errors} errors.',
    vi: 'Đã sync: ghi {written} file, bỏ qua {skipped} file vì git đang theo dõi, {errors} lỗi.',
  },
  'add.ok.open': { en: 'Open workspace', vi: 'Mở workspace' },
  'add.empty.title': { en: 'No workspaces yet', vi: 'Chưa có workspace nào' },
  'add.empty.text': {
    en: 'Add the first repo that should receive rules. ACC registers it and syncs it at once.',
    vi: 'Thêm repo đầu tiên cần nhận rules. ACC đăng ký và sync ngay.',
  },
  // Why a folder cannot be added.
  'add.p.not-git': {
    en: 'This folder is not in a git repository. Pick a repo, or run git init in it first.',
    vi: 'Thư mục này không nằm trong git repo. Hãy chọn một repo, hoặc chạy git init trước.',
  },
  'add.p.outside-home': {
    en: 'The repository is outside your home folder, so it cannot be added here.',
    vi: 'Repo nằm ngoài thư mục home nên không thêm được ở đây.',
  },
  'add.p.bad-id': {
    en: 'The folder name "{id}" cannot be a workspace id. Rename the folder using letters, digits, dot, dash or underscore.',
    vi: 'Tên thư mục "{id}" không dùng được làm workspace id. Hãy đổi tên bằng chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.',
  },
  'add.p.registered': { en: 'This repo is already a workspace ({other}).', vi: 'Repo này đã là một workspace ({other}).' },
  'add.p.id-taken': {
    en: 'The id "{id}" is already used by another workspace at {path}. Rename one of the folders.',
    vi: 'Id "{id}" đã được workspace khác dùng tại {path}. Hãy đổi tên một trong hai thư mục.',
  },
  'add.p.bad-profile': { en: 'This profile is not configured.', vi: 'Profile này chưa được cấu hình.' },
  'add.p.invalid-path': { en: 'This is not a valid folder path.', vi: 'Đường dẫn thư mục không hợp lệ.' },
  'add.p.sync-failed': { en: 'The repo was not added: {message}', vi: 'Chưa thêm được repo: {message}' },
  // Why a folder cannot be listed.
  'add.e.invalid': { en: 'Type an absolute path, or start with ~.', vi: 'Hãy gõ đường dẫn tuyệt đối, hoặc bắt đầu bằng ~.' },
  'add.e.not-found': { en: 'This folder does not exist.', vi: 'Thư mục này không tồn tại.' },
  'add.e.not-dir': { en: 'This is a file, not a folder.', vi: 'Đây là file, không phải thư mục.' },
  'add.e.outside-home': { en: 'Only folders inside your home folder can be browsed.', vi: 'Chỉ duyệt được thư mục trong thư mục home.' },
  'add.e.load': { en: 'Could not read the options: {message}', vi: 'Không đọc được các tuỳ chọn: {message}' },
} satisfies Record<string, Text>;

export type AddKey = keyof typeof ADD_DICT;

/** Copy of the tool switches in the workspace page. */
export const TOOLS_DICT = {
  'tools.title': { en: 'Workspace tools', vi: 'Công cụ của workspace' },
  'tools.hint': {
    en: 'Tools from registry/tools. Switching one off removes its MCP entry, skills and links from this repo. Saving syncs the repo.',
    vi: 'Công cụ trong registry/tools. Tắt một công cụ sẽ gỡ MCP entry, skill và link của nó khỏi repo này. Lưu sẽ sync repo.',
  },
  'tools.pinned': { en: 'pinned {v}', vi: 'ghim {v}' },
  'tools.installed': { en: 'installed {v}', vi: 'đã cài {v}' },
  'tools.missing': { en: 'not installed yet', vi: 'chưa cài' },
  'tools.purge': { en: 'Also delete its data in this repo ({what})', vi: 'Xoá luôn dữ liệu của nó trong repo này ({what})' },
  'tools.save': { en: 'Save and sync', vi: 'Lưu và sync' },
  'tools.saving': { en: 'Saving…', vi: 'Đang lưu…' },
  'tools.saved': { en: 'Saved and synced.', vi: 'Đã lưu và sync.' },
  'tools.load': { en: 'Could not read the tools: {message}', vi: 'Không đọc được danh sách công cụ: {message}' },
} satisfies Record<string, Text>;

export type ToolsKey = keyof typeof TOOLS_DICT;
