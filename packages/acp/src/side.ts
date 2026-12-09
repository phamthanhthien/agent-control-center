/*
 * The context a side chat starts with. ACC builds it from its own records, never the agent: the title of the main session, a
 * short summary of its last three turns and the files it has changed so far. It goes to the side agent in front of the first
 * question, and only there; the side thread records what the person typed.
 */

/** The whole block, in UTF-8 bytes. */
export const SEED_MAX_BYTES = 3072;
const TURNS = 3;
const FILES = 30;
const TITLE_CHARS = 200;
const PROMPT_CHARS = 160;
const REPLY_CHARS = 240;
const PATH_CHARS = 120;

export interface SeedTurn {
  turn: number;
  prompt: string;
  reply: string;
}

export interface SeedFile {
  path: string;
  /** `A`, `M`, `D` or `R`. */
  status: string;
}

export interface SeedInput {
  title: string | null;
  turns: SeedTurn[];
  files: SeedFile[];
}

const HEADER =
  '[ACC side chat. ACC wrote this context, not the agent. This is a read-only helper chat next to a session that is still working. ' +
  'Read and search files in this folder to answer. Do not change files or run commands. Keep answers short.]';

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Cut to at most `chars` characters (not splitting a surrogate pair), adding an ellipsis when it cut. */
function clip(text: string, chars: number): string {
  const chars_ = [...flat(text)];
  return chars_.length <= chars ? chars_.join('') : `${chars_.slice(0, Math.max(0, chars - 1)).join('')}…`;
}

/** Cut to at most `max` UTF-8 bytes on a character boundary. */
function clipBytes(text: string, max: number): string {
  if (Buffer.byteLength(text, 'utf8') <= max) return text;
  let out = '';
  let size = 0;
  for (const char of text) {
    const next = Buffer.byteLength(char, 'utf8');
    if (size + next > max) break;
    out += char;
    size += next;
  }
  return out;
}

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

function compose(title: string | null, turns: SeedTurn[], files: SeedFile[], hidden: number): string {
  const lines = [HEADER, `Session: ${title ? clip(title, TITLE_CHARS) : '(no title yet)'}`];
  if (turns.length > 0) {
    lines.push('Recent turns:');
    for (const turn of turns) {
      const reply = turn.reply ? clip(turn.reply, REPLY_CHARS) : '(no answer yet)';
      lines.push(`- Turn ${turn.turn}: asked "${clip(turn.prompt, PROMPT_CHARS)}" / answered "${reply}"`);
    }
  }
  if (files.length > 0 || hidden > 0) {
    lines.push('Changed files so far:');
    for (const file of files) lines.push(`${file.status} ${clip(file.path, PATH_CHARS)}`);
    if (hidden > 0) lines.push(`(${hidden} more)`);
  }
  return lines.join('\n');
}

/** The context block of a side chat. Never more than SEED_MAX_BYTES: the file list shrinks first, then the older turns. */
export function buildSideSeed(input: SeedInput): string {
  let turns = input.turns.slice(-TURNS);
  let files = input.files.slice(0, FILES);
  let hidden = input.files.length - files.length;
  const build = () => compose(input.title, turns, files, hidden);
  while (bytes(build()) > SEED_MAX_BYTES && files.length > 0) {
    files = files.slice(0, -1);
    hidden += 1;
  }
  while (bytes(build()) > SEED_MAX_BYTES && turns.length > 0) turns = turns.slice(1);
  return clipBytes(build(), SEED_MAX_BYTES);
}

export interface ReplayMessage {
  role: 'user' | 'agent';
  text: string;
}

const REPLAY_MESSAGES = 6;
const REPLAY_CHARS = 600;

/** The earlier text of a side chat, for a host that was stopped and started again. The newest messages win when it must be cut. */
export function buildReplay(messages: ReplayMessage[], maxBytes = 2048): string {
  let kept = messages.slice(-REPLAY_MESSAGES);
  if (kept.length === 0) return '';
  const build = () =>
    ['Earlier in this side chat:', ...kept.map((m) => `${m.role === 'user' ? 'Question' : 'Answer'}: ${clip(m.text, REPLAY_CHARS)}`)].join('\n');
  while (bytes(build()) > maxBytes && kept.length > 1) kept = kept.slice(1);
  return clipBytes(build(), maxBytes);
}
