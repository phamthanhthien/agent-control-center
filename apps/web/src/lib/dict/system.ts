import type { Text } from '@/components/acc/i18n';

/** Page dictionary for the System group (search, settings, onboarding, states). Keys follow mockups `ACC.dict`. */
export const SYSTEM_DICT = {
  'hint.st.tip': {
    en: 'One tooltip pattern for the whole app: an ⓘ button or a badge with data-tip. Essential information is never only in a tooltip.',
    vi: 'Một mẫu tooltip dùng cho toàn app: nút ⓘ hoặc badge có data-tip. Thông tin thiết yếu không bao giờ chỉ nằm trong tooltip.',
  },
} satisfies Record<string, Text>;
