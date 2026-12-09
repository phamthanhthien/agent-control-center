/** Lines kept in memory per run. The log file keeps everything. */
export const RING_LINES = 5000;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[()][A-Za-z0-9]/g;

/** Output of a program without colour and cursor codes. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

/** A progress line that redraws itself with `\r` shows only its last state. */
function settle(line: string): string {
  if (!line.includes('\r')) return line;
  const parts = line.split('\r').filter((part) => part !== '');
  return parts[parts.length - 1] ?? '';
}

/**
 * The newest lines of a run's output. A cursor is a line number counted from the start of the run, so a reader that polls with
 * the `next` it got never misses a line and never reads one twice, as long as it keeps up with the buffer size.
 */
export class RingBuffer {
  private kept: string[] = [];
  private pending = '';
  /** Completed lines since the start, including the ones that were dropped. */
  total = 0;

  constructor(private readonly capacity: number = RING_LINES) {}

  /** Number of the oldest line still held. */
  get first(): number {
    return this.total - this.kept.length;
  }

  push(chunk: string): void {
    const text = this.pending + stripAnsi(chunk);
    const parts = text.split('\n');
    this.pending = parts.pop() ?? '';
    for (const part of parts) {
      this.kept.push(settle(part));
      this.total += 1;
    }
    if (this.kept.length > this.capacity) this.kept.splice(0, this.kept.length - this.capacity);
  }

  /** Completed lines plus the unfinished last one. */
  lines(): string[] {
    const open = settle(this.pending);
    return open === '' ? [...this.kept] : [...this.kept, open];
  }

  /** The unfinished last line: a prompt that waits for input shows here before its newline arrives. */
  get partial(): string {
    return settle(this.pending);
  }

  /** Completed lines from number `after` on, and the cursor to ask with next time. */
  from(after: number): { lines: string[]; next: number; partial: string } {
    const start = Math.max(after, this.first);
    return { lines: this.kept.slice(start - this.first), next: this.total, partial: this.partial };
  }

  tail(count: number): string[] {
    const all = this.lines();
    return count >= all.length ? all : all.slice(all.length - count);
  }
}
