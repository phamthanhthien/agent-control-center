import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { bundleHook } from '../dist/bundle.js';

const out = path.join(import.meta.dirname, '..', 'dist', 'acc-hook.mjs');
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, bundleHook());
process.stdout.write(`wrote ${out}\n`);
