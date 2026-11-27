#!/usr/bin/env node
/**
 * Dev helper (not wired into `acc` CLI): print graph summary + rendered profile for a path.
 * Requires `pnpm --filter @acc/core build` first.
 *
 * Usage: node scripts/print-memory-graph.mjs [repoPath ...]
 */
import { Buffer } from 'node:buffer';
import { console } from 'node:console';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const roots = process.argv.slice(2);
if (roots.length === 0) {
  console.error('Usage: node scripts/print-memory-graph.mjs <repoPath> [morePaths...]');
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const distEntry = path.resolve(here, '../packages/core/dist/memory/graph/index.js');

let api;
try {
  api = await import(pathToFileURL(distEntry).href);
} catch (error) {
  console.error(`Failed to load ${distEntry}`);
  console.error('Run: pnpm --filter @acc/core build');
  console.error(error);
  process.exit(1);
}

const { scanRepo, linkRepos, buildProfile, renderProfile } = api;

const graphs = [];
for (const root of roots) {
  const abs = path.resolve(root);
  const started = performance.now();
  const graph = scanRepo(abs);
  const ms = performance.now() - started;
  graphs.push(graph);

  const counts = graph.entities.reduce((acc, e) => {
    acc[e.kind] = (acc[e.kind] ?? 0) + 1;
    return acc;
  }, {});
  const edgeCounts = graph.edges.reduce((acc, e) => {
    acc[e.kind] = (acc[e.kind] ?? 0) + 1;
    return acc;
  }, {});

  console.log(`\n=== ${graph.workspace} (${abs}) ===`);
  console.log(`scan: ${ms.toFixed(1)} ms`);
  console.log(`entities: ${JSON.stringify(counts)}`);
  console.log(`edges: ${JSON.stringify(edgeCounts)}`);
}

const cross = linkRepos(graphs);
if (cross.length) {
  console.log(`\n=== cross-repo edges (${cross.length}) ===`);
  for (const edge of cross.slice(0, 40)) {
    console.log(`${edge.kind}: ${edge.src} -> ${edge.dst}`);
  }
  if (cross.length > 40) console.log(`… +${cross.length - 40} more`);
}

for (const graph of graphs) {
  const related = [
    ...new Set(
      cross
        .filter((e) => e.src.includes(`:${graph.workspace}:`) || e.dst.includes(`:${graph.workspace}:`))
        .flatMap((e) => {
          const other = e.src.includes(`:${graph.workspace}:`) ? e.dst : e.src;
          const parts = other.split(':');
          return parts[1] ? [parts[1]] : [];
        })
    ),
  ].filter((w) => w !== graph.workspace);
  const auto = buildProfile(graph, { relatedRepos: related });
  const text = renderProfile(auto);
  console.log(`\n--- profile ${graph.workspace} (${Buffer.byteLength(text, 'utf8')} bytes) ---`);
  console.log(text || '(empty)');
}
