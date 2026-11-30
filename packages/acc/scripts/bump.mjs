// Bumps the version of @phamthanhthien/acc in this package.json and nothing else: no commit, no tag, no publish.
// Usage (from the clone): pnpm release:package patch|minor|major
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const level = process.argv[2];
if (!['patch', 'minor', 'major'].includes(level ?? '')) {
  process.stderr.write('Usage: node scripts/bump.mjs patch|minor|major\n');
  process.exit(1);
}
const file = path.join(import.meta.dirname, '..', 'package.json');
const text = readFileSync(file, 'utf8');
const current = /^(\s*)"version":\s*"(\d+)\.(\d+)\.(\d+)"/m.exec(text);
if (!current) {
  process.stderr.write('package.json has no plain x.y.z version\n');
  process.exit(1);
}
const [, indent, major, minor, patch] = current.map((part, i) => (i === 0 || i === 1 ? part : Number(part)));
const next = level === 'major' ? `${major + 1}.0.0` : level === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
writeFileSync(file, text.replace(current[0], `${indent}"version": "${next}"`));
process.stdout.write(
  `@phamthanhthien/acc ${major}.${minor}.${patch} -> ${next}\n` +
    `Next: commit packages/acc/package.json, then publish by pushing the tag acc-v${next} (the Publish workflow checks that it matches).\n`
);
