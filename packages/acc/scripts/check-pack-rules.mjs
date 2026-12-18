// What `npm pack` may and may not ship. Used by check-pack.mjs and its test.

/** Only these top-level entries may ship (`package.json` and the README/licence npm always adds). */
export const ALLOWED = [
  /^bin\//,
  /^dist\//,
  /^pack\//,
  /^dashboard\//,
  /^docs\/features\/(vi|en)\/[^/]+\.md$/,
  /^package\.json$/,
  /^README(\.md)?$/i,
  /^LICENSE(\.[a-z]+)?$/i,
  /^CHANGELOG(\.md)?$/i,
];

/** Paths that must never ship, wherever they appear. */
export const DENIED = [
  [/(^|\/)\.agents\//, '.agents/'],
  [/(^|\/)\.git(\/|$)/, '.git'],
  [/(^|\/)\.env(\.|$)/, '.env file'],
  [/\.(db|sqlite|sqlite3)(-wal|-shm)?$/, 'database file'],
  [/(^|\/)machine\.yaml$/, 'machine.yaml'],
  // apps/web stays in the repository as a reference and never ships.
  [/(^|\/)apps\/web(\/|$)/, 'apps/web'],
  [/(^|\/)registry\/project(\/|$)/, 'project rules folder'],
  [/(^|\/)project\/[^/]+\/facts\.json$/, 'project facts'],
  // Personal notes live in a docs/ folder at the package root (or directly under pack/). The one allowed exception is the
  // dashboard Docs pages, docs/features/{vi,en}/*.md. A docs/ folder further down is content: the vendored Archify skill
  // reads its own docs/ at run time.
  [/^(pack\/docs\/|docs\/(?!features\/(vi|en)\/[^/]+\.md$))/, 'docs/ at the package root'],
  [/\.(test|spec)\.[cm]?[jt]sx?$/, 'test file'],
  [/(^|\/)node_modules\//, 'node_modules'],
  [/\.(node|dylib|so|dll)$/, 'native binary'],
  [/(^|\/)(sharp|@img)([-/.]|$)/, 'sharp'],
  [/(^|\/)(sharp|libvips)[-_a-z0-9]*(darwin|linux|win32)/i, 'platform binary package'],
  [/(^|\/)\.next(\/|$)/, 'Next build output'],
  [/\.(log|map)$/, 'log or source map'],
];

/** The problems found in the list of files `npm pack` would publish (empty when it is clean). */
export function findProblems(files) {
  const problems = [];
  for (const file of files) {
    const denied = DENIED.find(([pattern]) => pattern.test(file));
    if (denied) problems.push(`${file}: ${denied[1]}`);
    else if (!ALLOWED.some((pattern) => pattern.test(file))) problems.push(`${file}: not in the allow-list`);
  }
  // The only acc.config.yaml allowed is the packaged one.
  for (const file of files) if (file.endsWith('acc.config.yaml') && file !== 'pack/acc.config.yaml') problems.push(`${file}: acc.config.yaml outside pack/`);
  if (!files.includes('pack/acc.config.yaml') || !files.includes('dist/bin.js') || !files.includes('bin/acc.js'))
    problems.push('pack/acc.config.yaml, dist/bin.js or bin/acc.js is missing');
  // The dashboard Docs page reads these; without them /docs says "No docs found".
  for (const locale of ['vi', 'en'])
    if (!files.some((file) => file.startsWith(`docs/features/${locale}/`) && file.endsWith('.md')))
      problems.push(`docs/features/${locale}/*.md is missing (the dashboard Docs page would be empty)`);
  return problems;
}
