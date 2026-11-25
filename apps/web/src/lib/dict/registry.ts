import type { Dict } from '@/components/acc/i18n';

/** ACC.dict hints from library.html, rule-detail.html and skill-detail.html (prompts, agents and versions have none). */
export const REGISTRY_DICT = {
  'lib.list': {
    en: 'Everything in the registry. Pick a rule or skill to preview it, or open its full page.',
    vi: 'Toàn bộ nội dung trong registry. Chọn rule hoặc skill để xem trước, hoặc mở trang đầy đủ.',
  },
  'lib.act': {
    en: 'When the agent applies this rule. Read-only in Phase 1; change it in the rule file.',
    vi: 'Khi nào agent áp dụng rule này. Phase 1 chỉ xem; sửa trong file rule.',
  },
  'lib.fm': { en: 'The settings at the top of the rule file, checked against the schema.', vi: 'Các thiết lập ở đầu file rule, được kiểm tra theo schema.' },
  'lib.out': {
    en: 'What each adapter would write for this rule. Preview only, nothing is written.',
    vi: 'Nội dung mỗi adapter sẽ ghi cho rule này. Chỉ xem trước, không ghi gì.',
  },
  'lib.body': { en: 'The instructions the agent reads, as markdown.', vi: 'Nội dung hướng dẫn agent đọc, dạng markdown.' },
  'rl.fm': {
    en: 'The settings at the top of the rule file. They decide when and how the rule is applied.',
    vi: 'Các thiết lập ở đầu file rule. Chúng quyết định khi nào và cách rule được áp dụng.',
  },
  'rl.body': { en: 'The instructions the agent reads, as markdown.', vi: 'Nội dung hướng dẫn mà agent đọc, dạng markdown.' },
  'rl.out': {
    en: 'The exact file each adapter would write for this rule. Pick an adapter to preview it.',
    vi: 'File chính xác mà mỗi adapter sẽ ghi cho rule này. Chọn adapter để xem trước.',
  },
  'rl.ap': {
    en: 'Repos that receive this rule and whether their copy still matches. Click a repo to open it.',
    vi: 'Các repo nhận rule này và bản của chúng còn khớp hay không. Bấm vào repo để mở.',
  },
  'rl.lint': { en: 'Automatic checks run by acc lint before a release.', vi: 'Các kiểm tra tự động do acc lint chạy trước khi phát hành.' },
  'rl.hist': { en: 'Releases that changed this rule, newest first.', vi: 'Các bản phát hành đã thay đổi rule này, mới nhất trước.' },
  'sk.fm': {
    en: 'The settings at the top of SKILL.md. The description tells the agent when to load the skill.',
    vi: 'Các thiết lập ở đầu SKILL.md. Phần description cho agent biết khi nào nên nạp skill.',
  },
  'sk.md': { en: 'The instructions the agent follows once the skill is loaded.', vi: 'Hướng dẫn agent làm theo sau khi skill được nạp.' },
  'sk.files': {
    en: 'Everything in the skill folder. Only SKILL.md is always loaded; the rest is read on demand.',
    vi: 'Mọi file trong thư mục skill. Chỉ SKILL.md luôn được nạp; phần còn lại đọc khi cần.',
  },
  'sk.del': {
    en: 'How each adapter gets this skill: as files, as an MCP prompt, or as an index line.',
    vi: 'Cách mỗi adapter nhận skill này: dạng file, MCP prompt hoặc một dòng chỉ mục.',
  },
  'sk.use': {
    en: 'How often agents called this skill through ACC MCP. Metadata only, no prompt content.',
    vi: 'Số lần agent gọi skill này qua ACC MCP. Chỉ metadata, không có nội dung prompt.',
  },
} satisfies Dict;

export type RegistryHint = keyof typeof REGISTRY_DICT;
