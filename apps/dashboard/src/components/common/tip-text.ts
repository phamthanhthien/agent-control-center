/** Drop every `<...>` run in one linear scan. The result is plain text, so a stray `<` or `>` left behind is harmless. */
export function stripTags(html: string): string {
  let out = '';
  let inTag = false;
  for (const char of html) {
    if (inTag) {
      if (char === '>') inTag = false;
    } else if (char === '<') {
      inTag = true;
    } else {
      out += char;
    }
  }
  return out;
}
