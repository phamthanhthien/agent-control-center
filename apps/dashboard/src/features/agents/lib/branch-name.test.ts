import { describe, expect, it } from 'vitest';
import { branchSuffix, defaultBranchName, slugify } from './branch-name';

describe('branch names', () => {
  it('slugifies a title', () => {
    expect(slugify('Fix the login bug!')).toBe('fix-the-login-bug');
    expect(slugify('   ')).toBe('session');
    expect(slugify('Sửa lỗi đăng nhập')).toBe('sua-loi-ang-nhap');
    expect(slugify('a'.repeat(60))).toHaveLength(40);
  });

  it('builds acc/<slug>-<4 chars>', () => {
    expect(defaultBranchName('Fix the login bug', 'ab12')).toBe('acc/fix-the-login-bug-ab12');
    expect(branchSuffix()).toMatch(/^[a-z0-9]{4}$/);
  });
});
