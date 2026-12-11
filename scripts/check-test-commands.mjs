#!/usr/bin/env node
/**
 * Fail when ACP/MCP run tests use POSIX-only shell syntax outside a posix /
 * describe.skip block. spawnGroup runs through cmd.exe on Windows, so tests that
 * need a shell command should use nodeCmd() from @acc/acp/runs/test-commands.
 *
 * Scanned paths:
 *   packages/acp/src/runs/*.test.ts
 *   packages/mcp/src/runs*.test.ts
 *   packages/mcp/src/children*.test.ts
 *
 * Forbidden (outside posix/describe.skip, and not on a // acc-posix-only line):
 *   - sh -c
 *   - pwd as a command token
 *   - $VAR shell vars (not ${...} JS templates)
 *   - exit N without /b
 *   - "; " inside a cmd/command string value
 *
 * `&&` is allowed. Put `// acc-posix-only` on a line to opt it out.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const OPT_OUT = /\/\/\s*acc-posix-only\b/;
const POSIX_ENTER = /\b(?:posix|describe\.skip)\s*\(/;
const SH_C = /\bsh\s+-c\b/;
const PWD = /(?:^|[\s`'";|&])pwd(?:$|[\s`'";|&])/;
const EXIT_N = /\bexit\s+(?!\/b\b)\d+/;
const CMD_KEY = /\b(?:cmd|command)\s*:/;
const STRING_LIT = /(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g;
const SHELL_VAR = /\$[A-Za-z_][A-Za-z0-9_]*/;

/** Blank out nodeCmd(...) so JS payloads are not scanned as shell. */
export function stripNodeCmdCalls(line) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    const start = line.indexOf('nodeCmd(', i);
    if (start < 0) {
      out += line.slice(i);
      break;
    }
    out += line.slice(i, start);
    let depth = 0;
    let j = start + 'nodeCmd'.length;
    for (; j < line.length; j += 1) {
      const ch = line[j];
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          j += 1;
          break;
        }
      }
    }
    out += 'nodeCmd()';
    i = j;
  }
  return out;
}

/** Extract cmd/command string literals from a line (after stripNodeCmdCalls). */
export function cmdStringLiterals(line) {
  const literals = [];
  const re = /\b(?:cmd|command)\s*:\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g;
  let match;
  while ((match = re.exec(line))) {
    literals.push(match[1].slice(1, -1));
  }
  return literals;
}

/** True when a quoted string holds a shell `$VAR` (not `db.$sqlite` or JS `${...}`). */
export function hasShellVarInString(line) {
  STRING_LIT.lastIndex = 0;
  let match;
  while ((match = STRING_LIT.exec(line))) {
    const body = match[1].slice(1, -1).replace(/\$\{[^}]*\}/g, '');
    if (SHELL_VAR.test(body)) return true;
  }
  return false;
}

export function findingsInLine(line) {
  if (OPT_OUT.test(line)) return [];
  const scanned = stripNodeCmdCalls(line);
  const findings = [];
  if (SH_C.test(scanned)) findings.push('sh -c');
  if (PWD.test(scanned)) findings.push('pwd');
  if (hasShellVarInString(scanned)) findings.push('$VAR');
  if (EXIT_N.test(scanned)) findings.push('exit N');
  if (CMD_KEY.test(scanned)) {
    for (const value of cmdStringLiterals(scanned)) {
      if (value.includes('; ')) {
        findings.push('"; " in cmd/command string');
        break;
      }
    }
  }
  return findings;
}

/**
 * Walk lines and report POSIX-only hits outside posix()/describe.skip() blocks.
 * Brace depth is approximate (good enough for our tests); strings are not fully parsed.
 */
export function scanSource(source, filePath = 'file') {
  const lines = source.split(/\r?\n/);
  const problems = [];
  let posixDepth = 0;
  let braceDepth = 0;
  let posixBraceStart = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNo = index + 1;

    if (posixDepth === 0 && POSIX_ENTER.test(stripNodeCmdCalls(line))) {
      posixDepth = 1;
      posixBraceStart = braceDepth;
    }

    const hits = posixDepth > 0 ? [] : findingsInLine(line);
    for (const hit of hits) {
      problems.push(`${filePath}:${lineNo}: POSIX-only test command (${hit})`);
    }

    for (const ch of line) {
      if (ch === '{') braceDepth += 1;
      if (ch === '}') {
        braceDepth -= 1;
        if (posixDepth > 0 && posixBraceStart !== null && braceDepth <= posixBraceStart) {
          posixDepth = 0;
          posixBraceStart = null;
        }
      }
    }
  }

  return problems;
}

function listTestFiles() {
  const files = [];
  const acpRuns = path.join(root, 'packages/acp/src/runs');
  for (const name of readdirSync(acpRuns)) {
    // The checker unit test intentionally embeds POSIX samples; do not scan it.
    if (name === 'check-test-commands.test.ts') continue;
    if (name.endsWith('.test.ts')) files.push(path.join(acpRuns, name));
  }
  const mcpSrc = path.join(root, 'packages/mcp/src');
  for (const name of readdirSync(mcpSrc)) {
    if (/^(runs|children).*\.test\.ts$/.test(name)) files.push(path.join(mcpSrc, name));
  }
  return files.filter((file) => statSync(file).isFile());
}

export function scanFiles(files) {
  const problems = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const rel = path.relative(root, file).split(path.sep).join('/');
    problems.push(...scanSource(source, rel));
  }
  return problems;
}

function main() {
  const problems = scanFiles(listTestFiles());
  if (problems.length) {
    process.stderr.write(`${problems.join('\n')}\n`);
    process.stderr.write(`check-test-commands: ${problems.length} problem(s)\n`);
    process.exit(1);
  }
  process.stdout.write(`ok ${listTestFiles().length} test files\n`);
}

const isMain = Boolean(process.argv[1]) && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
if (isMain) main();
