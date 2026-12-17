/*
 * A small ANSI parser for recorded terminal output. It keeps the 16 basic colors, bold, dim, italic and underline as
 * class names and drops every other escape sequence (cursor moves, 256-color and RGB codes, OSC titles and links).
 */

export interface AnsiSpan {
  text: string;
  className: string;
}

// Literal class names so Tailwind picks them up.
const FG: Record<number, string> = {
  30: 'text-muted-foreground',
  31: 'text-red-600 dark:text-red-400',
  32: 'text-green-700 dark:text-green-400',
  33: 'text-yellow-700 dark:text-yellow-300',
  34: 'text-blue-600 dark:text-blue-400',
  35: 'text-fuchsia-600 dark:text-fuchsia-400',
  36: 'text-cyan-700 dark:text-cyan-400',
  37: 'text-foreground',
};

// CSI sequences (ESC [ ... final byte), OSC sequences (ESC ] ... BEL or ESC \) and lone two-byte escapes.
// eslint-disable-next-line no-control-regex -- ESC and BEL are what the pattern matches.
const ESCAPE = /\x1b\[([0-9;?]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

// eslint-disable-next-line no-control-regex -- ESC is what the pattern matches.
const HAS_ESCAPE = /\x1b[[\]@-Z\\-_]/;

export function hasAnsi(text: string): boolean {
  return HAS_ESCAPE.test(text);
}

interface Style {
  fg: string;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
}

const PLAIN: Style = { fg: '', bold: false, dim: false, italic: false, underline: false };

function classOf(s: Style): string {
  return [s.fg, s.bold && 'font-semibold', s.dim && 'opacity-70', s.italic && 'italic', s.underline && 'underline'].filter(Boolean).join(' ');
}

function apply(style: Style, params: string): Style {
  const codes = params === '' ? [0] : params.split(';').map((p) => Number(p) || 0);
  let s = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i]!;
    if (c === 0) s = { ...PLAIN };
    else if (c === 1) s.bold = true;
    else if (c === 2) s.dim = true;
    else if (c === 3) s.italic = true;
    else if (c === 4) s.underline = true;
    else if (c === 22) s.bold = s.dim = false;
    else if (c === 23) s.italic = false;
    else if (c === 24) s.underline = false;
    else if (c === 39) s.fg = '';
    else if (c >= 30 && c <= 37) s.fg = FG[c]!;
    else if (c >= 90 && c <= 97) s.fg = FG[c - 60]!;
    // 38/48;5;n and 38/48;2;r;g;b: skip the arguments, keep the current color.
    else if (c === 38 || c === 48) i += codes[i + 1] === 5 ? 2 : codes[i + 1] === 2 ? 4 : 0;
  }
  return s;
}

/** Splits text into styled runs. Adjacent runs with the same style are merged. */
export function parseAnsi(text: string): AnsiSpan[] {
  const out: AnsiSpan[] = [];
  let style = PLAIN;
  let last = 0;
  const push = (chunk: string) => {
    if (!chunk) return;
    const className = classOf(style);
    const prev = out[out.length - 1];
    if (prev && prev.className === className) prev.text += chunk;
    else out.push({ text: chunk, className });
  };
  for (const m of text.matchAll(ESCAPE)) {
    push(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[2] === 'm') style = apply(style, m[1] ?? '');
  }
  push(text.slice(last));
  return out;
}

/** The text without any escape sequence, for copying. */
export function stripAnsi(text: string): string {
  return text.replace(ESCAPE, '');
}
