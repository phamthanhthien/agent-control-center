import { redactText } from '@acc/hooks-runtime';
import type { RunStatus } from '@acc/db';

export const FAILURE_LINES = 200;
export const FAILURE_BYTES = 8192;

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

export interface FailureInput {
  cmd: string;
  exitCode: number | null;
  status: RunStatus;
  lines: string[];
}

function headline(input: FailureInput): string {
  if (input.status === 'timeout') return `The command \`${input.cmd}\` timed out and was killed.`;
  if (input.status === 'stopped') return `The command \`${input.cmd}\` was stopped.`;
  if (input.exitCode === null) return `The command \`${input.cmd}\` failed.`;
  return `The command \`${input.cmd}\` failed (exit code ${input.exitCode}).`;
}

/**
 * What "Send to agent" puts in the composer: the command, how it ended and the end of its output (the last 200 lines, at most
 * 8 KB, secrets redacted). The person edits it before it is sent.
 */
export function failureBlock(input: FailureInput): string {
  const head = headline(input);
  const wanted = input.lines.slice(-FAILURE_LINES).map((line) => redactText(line));
  const cut = (omitted: number): string => (omitted > 0 ? `(${omitted} earlier lines omitted)\n` : '');
  const wrap = (kept: string[], omitted: number): string =>
    `${head}\n\nLast output:\n\`\`\`\n${cut(omitted)}${kept.join('\n')}${kept.length > 0 ? '\n' : ''}\`\`\`\n`;
  let start = 0;
  let omitted = input.lines.length - wanted.length;
  let block = wrap(wanted, omitted);
  while (bytes(block) > FAILURE_BYTES && start < wanted.length) {
    start += 1;
    omitted = input.lines.length - wanted.length + start;
    block = wrap(wanted.slice(start), omitted);
  }
  if (bytes(block) > FAILURE_BYTES) block = Buffer.from(block, 'utf8').subarray(0, FAILURE_BYTES).toString('utf8');
  return block;
}
