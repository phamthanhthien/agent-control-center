export type Locale = 'en' | 'vi';

export const LOCALES: readonly Locale[] = ['en', 'vi'];

/** The cookie that mirrors `acc-lang` of localStorage, so the server renders text (the docs) in the same language. */
export const LOCALE_COOKIE = 'acc-lang';

export const parseLocale = (value: string | undefined | null): Locale => (value === 'vi' ? 'vi' : 'en');

export const copy = {
  en: {
    overview: 'Overview',
    workspaces: 'Workspaces',
    machines: 'Machines',
    activity: 'Activity',
    registry: 'Registry',
    integrations: 'Integrations',
    system: 'System',
    allRepos: 'All repos',
    drift: 'Drift',
    empty: 'No repositories yet. Run acc sync in a repo.',
    synced: 'Synced',
    drifted: 'Drifted',
    back: 'Back to workspaces',
    hint: 'Status is the hash of files ACC last wrote.',
    redact: 'Redact names',
    theme: 'Theme',
  },
  vi: {
    overview: 'Tổng quan',
    workspaces: 'Kho mã',
    machines: 'Máy',
    activity: 'Hoạt động',
    registry: 'Registry',
    integrations: 'Tích hợp',
    system: 'Hệ thống',
    allRepos: 'Mọi repo',
    drift: 'Lệch',
    empty: 'Chưa có repo. Chạy acc sync trong một repo.',
    synced: 'Khớp',
    drifted: 'Lệch',
    back: 'Về danh sách kho',
    hint: 'Trạng thái là hash của file ACC đã ghi.',
    redact: 'Che tên',
    theme: 'Giao diện',
  },
} as const;

export const hints = {
  en: { drift: 'A managed file on disk does not match the last sync hash.', synced: 'Every managed file matches the hash ACC wrote.' },
  vi: { drift: 'File do ACC quản lý trên đĩa khác hash lần sync cuối.', synced: 'Mọi file ACC quản lý khớp hash đã ghi.' },
} as const;
