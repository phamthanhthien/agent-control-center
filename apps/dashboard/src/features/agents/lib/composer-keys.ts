/* What a key press does in the message box. Pure, so the rules (and the Vietnamese Telex case) have tests. */

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  /** True while an input method composes text. */
  isComposing?: boolean;
  /** 229 on a key press an input method handles. Safari reports it for the Enter that confirms a word. */
  keyCode?: number;
}

/**
 * `send` for Enter and for Cmd or Ctrl+Enter. `null` for everything else, so the browser does its own thing: Shift+Enter adds a
 * new line. Enter never sends while an input method composes a word (Telex, Pinyin, Kana): that Enter only confirms the word.
 */
export function keyIntent(event: KeyLike, composingRecently = false): 'send' | null {
  if (event.key !== 'Enter') return null;
  if (event.isComposing || event.keyCode === 229 || composingRecently) return null;
  if (event.shiftKey || event.altKey) return null;
  return 'send';
}
