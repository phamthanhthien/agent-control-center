#!/usr/bin/env node
import { existsSync } from 'node:fs';
import process from 'node:process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const built = path.join(import.meta.dirname, '..', 'dist', 'bin.js');
if (!existsSync(built)) {
  process.stderr.write('acc is not built yet. From the repository root run: pnpm build\n');
  process.exit(1);
}
await import(pathToFileURL(built).href);
