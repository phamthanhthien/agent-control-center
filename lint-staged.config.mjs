import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const repoRoot = process.cwd();

function findEslintRoots(dir, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.next' || entry.name === '.turbo' || entry.name === '.git') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (existsSync(path.join(full, 'eslint.config.mjs'))) {
      found.push(full);
    }
    findEslintRoots(full, found);
  }

  return found;
}

const eslintRoots = findEslintRoots(repoRoot).sort((left, right) => right.length - left.length);

function quote(value) {
  return `"${value.replaceAll('"', '\\"')}"`;
}

function eslintCommands(filenames) {
  const groups = new Map();

  for (const filename of filenames) {
    const absolute = path.resolve(repoRoot, filename);
    const root = eslintRoots.find((candidate) => absolute === candidate || absolute.startsWith(candidate + path.sep)) ?? repoRoot;
    const files = groups.get(root) ?? [];
    files.push(path.relative(root, absolute));
    groups.set(root, files);
  }

  return [...groups.entries()].map(([root, files]) => {
    const relativeRoot = path.relative(repoRoot, root) || '.';
    return `pnpm --dir ${quote(relativeRoot)} exec eslint --fix --no-warn-ignored ${files.map(quote).join(' ')}`;
  });
}

function prettierCommand(filenames) {
  return `prettier --write ${filenames.map((filename) => quote(path.resolve(repoRoot, filename))).join(' ')}`;
}

// Design mockups and throwaway agent task scripts are not part of the linted codebase.
function skipDesign(filenames) {
  return filenames.filter((filename) => {
    const normalized = filename.split(path.sep).join('/');
    return !normalized.includes('docs/design/') && !normalized.includes('.agents/tasks/');
  });
}

export default {
  '*.{ts,tsx,js,jsx,mjs}': (filenames) => {
    const files = skipDesign(filenames);
    if (files.length === 0) return [];
    return [...eslintCommands(files), prettierCommand(files)];
  },
  '*.{json,yml,yaml,css}': (filenames) => {
    const files = skipDesign(filenames);
    if (files.length === 0) return [];
    return [prettierCommand(files)];
  },
};
