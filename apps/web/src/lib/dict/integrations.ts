import type { Text } from '@/components/acc/i18n';

/** Page hints from the ACC.dict() blocks of targets.html and mcp-hooks.html (keys without the `hint.` prefix). */
export const HINTS = {
  'tg.page': {
    en: 'Each card is one AI tool ACC can write files for. Turn adapters on per repo from the repo detail page.',
    vi: 'Mỗi thẻ là một công cụ AI mà ACC có thể ghi file cho. Bật adapter cho từng repo ở trang chi tiết repo.',
  },
  'mh.mcp': {
    en: 'Servers agents can call. One definition in the registry is written into each adapter’s config.',
    vi: 'Các server mà agent có thể gọi. Một định nghĩa trong registry được ghi vào cấu hình của từng adapter.',
  },
  'mh.hk': {
    en: 'Commands that run at set moments in an agent session, such as checks or policy. Each canonical event maps to the adapter’s native one.',
    vi: 'Các lệnh chạy ở những thời điểm nhất định trong session agent, như kiểm tra hoặc chính sách. Mỗi canonical event được ánh xạ sang event gốc của adapter.',
  },
  'mh.ad': {
    en: 'Which hook file each adapter receives and whether it still matches.',
    vi: 'File hook mà mỗi adapter nhận và việc nó còn khớp hay không.',
  },
} as const satisfies Record<string, Text>;
