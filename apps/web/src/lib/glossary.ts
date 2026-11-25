import type { Locale } from './i18n';

/** Plain-text glossary from docs/design (EN/VI). */
export const glossary: Record<string, Record<Locale, string>> = {
  delivery: {
    en: 'Delivery: local keeps generated files out of git via .git/info/exclude. Committed files are part of the repo.',
    vi: 'Delivery: local ghi file nhưng giấu khỏi git bằng .git/info/exclude. Committed thì file được commit vào repo.',
  },
  mode_hybrid: {
    en: 'hybrid: the repo keeps the bootstrap rule, critical rules, MCP config and hooks. Other rules are served by ACC MCP.',
    vi: 'hybrid: repo giữ bootstrap rule, rule critical, cấu hình MCP và hooks. Các rule khác do ACC MCP phục vụ.',
  },
  mode_always: { en: 'always: applied in every session.', vi: 'always: áp dụng ở mọi session.' },
  mode_glob: { en: 'glob: applied when touched files match the pattern.', vi: 'glob: áp dụng khi file đang sửa khớp glob.' },
  st_drift: {
    en: 'Drift: a generated file on disk no longer matches what ACC rendered.',
    vi: 'Drift: file sinh ra trên đĩa không còn khớp bản ACC render.',
  },
  st_synced: { en: 'Synced: every generated file matches the expected hash.', vi: 'Synced: mọi file sinh ra đều khớp hash mong đợi.' },
  flag_locked: { en: 'locked: cannot be overridden locally. Drift is restored.', vi: 'locked: không ghi đè ở local. Drift được khôi phục.' },
  flag_critical: { en: 'critical: always written as a file, even in hybrid mode.', vi: 'critical: luôn ghi thành file, kể cả ở hybrid.' },
};
