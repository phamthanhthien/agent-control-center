/**
 * Linear-time string helpers. They replace regexes such as `/\/+$/`, `/^-+|-+$/g`, `/\s*$/` and
 * `/<tag>[\s\S]*?<\/tag>/g`, which backtrack quadratically on long adversarial input.
 */

/** Remove every trailing character that is listed in `chars`. */
export function trimEndChars(value: string, chars: string): string {
  let end = value.length;
  while (end > 0 && chars.includes(value[end - 1]!)) end -= 1;
  return end === value.length ? value : value.slice(0, end);
}

/** Remove every leading character that is listed in `chars`. */
export function trimStartChars(value: string, chars: string): string {
  let start = 0;
  while (start < value.length && chars.includes(value[start]!)) start += 1;
  return start === 0 ? value : value.slice(start);
}

/** Remove the characters listed in `chars` from both ends. */
export function trimChars(value: string, chars: string): string {
  return trimStartChars(trimEndChars(value, chars), chars);
}

/** Remove trailing `/` and `\` characters. */
export function trimTrailingSeparators(value: string): string {
  return trimEndChars(value, '/\\');
}

/** Remove trailing `/` characters. */
export function trimTrailingSlashes(value: string): string {
  return trimEndChars(value, '/');
}

function asciiLower(value: string): string {
  // Not `toLowerCase()`: that can change the length of the string, which would shift every index.
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out += code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : value[i]!;
  }
  return out;
}

export interface ReplaceBetweenOptions {
  /** Match `begin` and `end` ignoring ASCII case. */
  ignoreCase?: boolean;
  /** Replace only the first region. Default: all of them. */
  firstOnly?: boolean;
  /** Also swallow one `\n` right after the end marker. */
  eatNewline?: boolean;
}

/**
 * Replace each `begin ... end` region (markers included) with `replacement`. The nearest `end` after a
 * `begin` closes the region, like the lazy regex `begin[\s\S]*?end`. A `begin` with no `end` after it is
 * left in place, and so is everything after it. One pass, linear in the input length.
 */
export function replaceBetween(text: string, begin: string, end: string, replacement: string, options: ReplaceBetweenOptions = {}): string {
  if (!begin || !end) return text;
  const haystack = options.ignoreCase ? asciiLower(text) : text;
  const open = options.ignoreCase ? asciiLower(begin) : begin;
  const close = options.ignoreCase ? asciiLower(end) : end;
  let out = '';
  let cursor = 0;
  for (;;) {
    const start = haystack.indexOf(open, cursor);
    if (start < 0) break;
    const stop = haystack.indexOf(close, start + open.length);
    // No end marker after this begin means none after any later begin either.
    if (stop < 0) break;
    let next = stop + close.length;
    if (options.eatNewline && text[next] === '\n') next += 1;
    out += text.slice(cursor, start) + replacement;
    cursor = next;
    if (options.firstOnly) break;
  }
  return cursor === 0 ? text : out + text.slice(cursor);
}

/** Whether `text` holds a `begin ... end` region (see `replaceBetween`). */
export function hasBetween(text: string, begin: string, end: string): boolean {
  const start = text.indexOf(begin);
  return start >= 0 && text.indexOf(end, start + begin.length) >= 0;
}

/** Remove `<private>...</private>` blocks (any case), replacing each with `replacement`. */
export function replacePrivateBlocks(text: string, replacement: string): string {
  return replaceBetween(text, '<private>', '</private>', replacement, { ignoreCase: true });
}

/** Remove all `<!-- ... -->` comments, repeating until none is left so nested markers cannot survive. */
export function stripHtmlComments(text: string): string {
  let current = text;
  for (;;) {
    const next = replaceBetween(current, '<!--', '-->', '');
    if (next === current) return current;
    current = next;
  }
}
