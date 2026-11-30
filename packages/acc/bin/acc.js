#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

// Keep this check free of syntax newer than Node 18, so an old Node reaches the message instead of a SyntaxError.
const MIN = [22, 16, 0];
const have = process.versions.node.split('.').map((part) => Number.parseInt(part, 10));
const tooOld = MIN.reduce((verdict, need, i) => (verdict !== 0 ? verdict : Math.sign((have[i] ?? 0) - need)), 0) < 0;
if (tooOld) {
  process.stderr.write(
    `acc needs Node.js ${MIN.join('.')} or newer (found ${process.versions.node}).\n` +
      'Upgrade Node (for example with nvm: nvm install 22) and run acc again.\n'
  );
  process.exit(1);
}

const built = path.join(import.meta.dirname, '..', 'dist', 'bin.js');
if (!existsSync(built)) {
  process.stderr.write('acc is not built. In the repository, run: pnpm --filter @phamthanhthien/acc build\n');
  process.exit(1);
}
await import(pathToFileURL(built).href);
