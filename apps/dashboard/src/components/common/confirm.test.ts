import { describe, expect, it } from 'vitest';
import { CONFIRM } from '@/lib/i18n/shell-dict';
import { fillConfirm } from './Confirm';

describe('fillConfirm', () => {
  const known = { repo: 'my-repo', machine: 'my-box', rules: 'rules@2.0.0', preset: 'team-x', presetVersion: '2.1.0' };

  it('fills real values into every placeholder', () => {
    expect(fillConfirm(CONFIRM.restore.en[1], known)).toContain('hand edits in my-repo will be overwritten with the files generated from rules@2.0.0.');
    expect(fillConfirm(CONFIRM.syncAll.vi[1], known)).toContain('đã đăng ký trên my-box ở rules@2.0.0.');
    expect(fillConfirm(CONFIRM.speckitUpdate.en[0], known)).toBe('Update preset team-x to 2.1.0?');
    expect(fillConfirm(CONFIRM.speckitUpdate.vi[0], known)).toBe('Cập nhật preset team-x lên 2.1.0?');
    expect(fillConfirm(CONFIRM.syncRepo.en[2], known)).toBe('Sync repo');
  });

  it('still reads correctly when a value is unknown', () => {
    expect(fillConfirm(CONFIRM.restore.en[0], {})).toBe('Restore files from source?');
    expect(fillConfirm(CONFIRM.restore.en[1], {})).toContain(
      'hand edits in this workspace will be overwritten with the files generated from the registry rules.'
    );
    expect(fillConfirm(CONFIRM.syncAll.en[1], {})).toMatch(/^Runs sync for every registered workspace\. Files/);
    expect(fillConfirm(CONFIRM.speckitUpdate.en[0], {})).toBe('Update the preset?');
    expect(fillConfirm(CONFIRM.speckitUpdate.en[0], { preset: 'team-x' })).toBe('Update preset team-x?');
    expect(fillConfirm(CONFIRM.restore.en[0], {})).not.toMatch(/[{}]/);
  });

  it('builds the cli string from the same placeholders', () => {
    expect(fillConfirm(CONFIRM.restore.cli, known)).toBe('acc sync my-repo --force');
    expect(fillConfirm(CONFIRM.restore.cli, {})).toBe('acc sync <workspace> --force');
    expect(fillConfirm(CONFIRM.disableTarget.cli, known)).toBe('acc target disable <adapter> --workspace my-repo');
    expect(fillConfirm(CONFIRM.speckitUpdate.cli, known)).toBe('acc speckit preset update team-x');
  });
});
