import { describe, expect, it } from 'vitest';
import { keyIntent, type KeyLike } from './composer-keys';

const key = (patch: Partial<KeyLike> = {}): KeyLike => ({ key: 'Enter', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...patch });

describe('keyIntent', () => {
  it('sends on Enter, Cmd+Enter and Ctrl+Enter', () => {
    expect(keyIntent(key())).toBe('send');
    expect(keyIntent(key({ metaKey: true }))).toBe('send');
    expect(keyIntent(key({ ctrlKey: true }))).toBe('send');
  });

  it('leaves Shift+Enter, Alt+Enter and other keys to the browser', () => {
    expect(keyIntent(key({ shiftKey: true }))).toBeNull();
    expect(keyIntent(key({ altKey: true }))).toBeNull();
    expect(keyIntent(key({ key: 'a' }))).toBeNull();
  });

  it('never sends while an input method composes (Telex confirms a word with Enter)', () => {
    expect(keyIntent(key({ isComposing: true }))).toBeNull();
    expect(keyIntent(key({ keyCode: 229 }))).toBeNull();
    expect(keyIntent(key({ metaKey: true, isComposing: true }))).toBeNull();
    // Safari fires compositionend before the Enter key press: the caller says composition just ended.
    expect(keyIntent(key(), true)).toBeNull();
  });
});
