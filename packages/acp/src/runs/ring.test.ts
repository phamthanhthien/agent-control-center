import { describe, expect, it } from 'vitest';
import { RingBuffer } from './ring.js';

describe('RingBuffer', () => {
  it('splits chunks into lines, also when a line arrives in pieces', () => {
    const ring = new RingBuffer(10);
    ring.push('one\ntw');
    ring.push('o\nthree');
    expect(ring.lines()).toEqual(['one', 'two', 'three']);
  });

  it('keeps only the newest lines and counts the ones it dropped', () => {
    const ring = new RingBuffer(3);
    ring.push('1\n2\n3\n4\n5\n');
    expect(ring.lines()).toEqual(['3', '4', '5']);
    expect(ring.total).toBe(5);
    expect(ring.first).toBe(2);
  });

  it('default size is 5000 lines', () => {
    const ring = new RingBuffer();
    ring.push(Array.from({ length: 6000 }, (_, i) => String(i)).join('\n') + '\n');
    expect(ring.lines()).toHaveLength(5000);
    expect(ring.lines()[0]).toBe('1000');
  });

  it('reads from a line number, and tails', () => {
    const ring = new RingBuffer(4);
    ring.push('a\nb\nc\nd\ne\nf\n');
    expect(ring.from(4)).toEqual({ lines: ['e', 'f'], next: 6, partial: '' });
    // A cursor older than the buffer starts at the oldest line kept.
    expect(ring.from(0).lines).toEqual(['c', 'd', 'e', 'f']);
    expect(ring.tail(2)).toEqual(['e', 'f']);
  });

  it('treats CRLF as one line break and drops a lone carriage return redraw', () => {
    const ring = new RingBuffer(10);
    ring.push('a\r\nprogress 10%\rprogress 100%\r\nb\n');
    expect(ring.lines()).toEqual(['a', 'progress 100%', 'b']);
  });

  it('shows the unfinished last line', () => {
    const ring = new RingBuffer(10);
    ring.push('done\nwaiting');
    expect(ring.lines()).toEqual(['done', 'waiting']);
    ring.push(' more\n');
    expect(ring.lines()).toEqual(['done', 'waiting more']);
  });
});
