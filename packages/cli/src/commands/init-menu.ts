import type { Readable, Writable } from 'node:stream';
import { choiceFromMenu, detectInstalledTools, detectMenuTools, targetsFromMenu } from './tool-detect.js';
import type { MenuDetection, TargetChoice, ToolDetection } from './tool-detect.js';

/*
 * The checkbox menu of `acc init`. Raw-mode keys only (no prompt library), so the npm package stays light. Windows terminals
 * (PowerShell, Git Bash, Windows Terminal) send the same VT sequences as macOS and Linux once Node puts stdin in raw mode.
 */

export type MenuKey = 'up' | 'down' | 'toggle' | 'all' | 'enter' | 'cancel';

/** One chunk of terminal input to the keys it holds. A lone ESC is cancel; arrow keys arrive as `ESC [ A` or `ESC O A`. */
export function parseKeys(chunk: string): MenuKey[] {
  const keys: MenuKey[] = [];
  for (let i = 0; i < chunk.length; i += 1) {
    const ch = chunk[i] ?? '';
    if (ch === '\x1b') {
      const next = chunk[i + 1];
      if (next === '[' || next === 'O') {
        const code = chunk[i + 2];
        if (code === 'A') keys.push('up');
        else if (code === 'B') keys.push('down');
        i += 2;
      } else keys.push('cancel');
    } else if (ch === '\x03') keys.push('cancel');
    else if (ch === '\r' || ch === '\n') {
      keys.push('enter');
      if (ch === '\r' && chunk[i + 1] === '\n') i += 1;
    } else if (ch === ' ') keys.push('toggle');
    else if (ch === 'a' || ch === 'A') keys.push('all');
    else if (ch === 'k') keys.push('up');
    else if (ch === 'j') keys.push('down');
  }
  return keys;
}

export interface MenuOptions {
  input: Readable & { setRawMode?: (mode: boolean) => unknown; isTTY?: boolean };
  output: Writable;
}

function label(item: MenuDetection): string {
  return `${item.label} ${item.found ? '(detected)' : '(not installed)'}`;
}

function render(items: MenuDetection[], checked: boolean[], cursor: number): string {
  const rows = items.map((item, index) => `${index === cursor ? '>' : ' '} [${checked[index] ? 'x' : ' '}] ${label(item)}`);
  return [...rows, 'up/down move, space toggles, a toggles all, enter confirms, esc cancels'].join('\n');
}

/**
 * Show the menu and resolve with the ticked tool ids, or null when cancelled. Detected tools start ticked.
 * Every key is handled in order, so a pasted burst of input behaves like typing.
 */
export function pickTools(items: MenuDetection[], options: MenuOptions): Promise<string[] | null> {
  const { input, output } = options;
  const checked = items.map((item) => item.found);
  let cursor = 0;
  let drawn = 0;
  const draw = (): void => {
    const text = render(items, checked, cursor);
    output.write(`${drawn > 0 ? `\x1b[${drawn}F\x1b[J` : ''}${text}\n`);
    drawn = text.split('\n').length;
  };
  return new Promise((resolve) => {
    const finish = (value: string[] | null): void => {
      input.removeListener('data', onData);
      input.setRawMode?.(false);
      input.pause();
      resolve(value);
    };
    const onData = (data: Buffer | string): void => {
      for (const key of parseKeys(data.toString())) {
        if (key === 'cancel') return finish(null);
        if (key === 'enter') return finish(items.filter((_item, index) => checked[index]).map((item) => item.id));
        if (key === 'up') cursor = (cursor + items.length - 1) % items.length;
        else if (key === 'down') cursor = (cursor + 1) % items.length;
        else if (key === 'toggle') checked[cursor] = !checked[cursor];
        else if (key === 'all') {
          const every = checked.every(Boolean);
          checked.fill(!every);
        }
      }
      draw();
    };
    output.write('Which AI tools should acc set up?\n');
    input.setRawMode?.(true);
    input.resume();
    input.on('data', onData);
    draw();
  });
}

export interface MenuGate {
  explicitTargets: boolean;
  yes: boolean;
  json: boolean;
  noMenu: boolean;
  stdinTTY: boolean;
  stdoutTTY: boolean;
  ci: boolean;
}

/** The menu shows only to a person at a terminal: not with `--target`, `--yes`, `--json`, `--no-menu`, in CI or when piped. */
export function shouldShowMenu(gate: MenuGate): boolean {
  if (gate.explicitTargets || gate.yes || gate.json || gate.noMenu || gate.ci) return false;
  return gate.stdinTTY && gate.stdoutTTY;
}

/** The lines printed after the menu: what will be written, so the user sees it before the writes happen. */
export function summarize(choice: TargetChoice, user: boolean): string[] {
  if (choice.chosen.length === 0) return ['Nothing selected: only the machine info will be written.'];
  const lines = [`Setting up: ${choice.chosen.join(', ')}.`, 'Writes ~/.acc/machine.yaml and ~/.acc/acc.db.'];
  if (user) lines.push('Writes the user-level MCP entry, hooks and handoff rule for each selected tool.');
  return lines;
}

export type MenuOutcome = { cancelled: true } | { cancelled: false; choice: TargetChoice };

/** Run the menu on detected tools and turn the answer into a choice. Cancel means nothing may be written. */
export async function chooseWithMenu(options: MenuOptions, detections: ToolDetection[] = detectInstalledTools()): Promise<MenuOutcome> {
  const picked = await pickTools(detectMenuTools(), options);
  if (picked === null) return { cancelled: true };
  return { cancelled: false, choice: choiceFromMenu(detections, targetsFromMenu(picked)) };
}
