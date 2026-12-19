import { readFileSync, mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parse, stringify } from 'yaml';
import { z } from 'zod';

export const gatewayDecision = z.enum(['allow', 'ask', 'deny']);
const access = z.enum(['read', 'write', 'destructive']);
export type GatewayAccess = z.infer<typeof access>;
export type GatewayDecision = z.infer<typeof gatewayDecision>;
const rule = z.union([
  gatewayDecision,
  z.strictObject({ access: access.optional(), approval: gatewayDecision.optional() }).refine((r) => r.access || r.approval),
]);
const servers = z.record(z.string(), z.strictObject({ trustAnnotations: z.boolean().optional(), tools: z.record(z.string(), rule).optional() }));
const schema = z.strictObject({
  defaults: z.strictObject({ read: gatewayDecision.optional(), write: gatewayDecision.optional(), destructive: gatewayDecision.optional() }).optional(),
  servers: servers.optional(),
  workspaces: z.record(z.string(), z.strictObject({ servers })).optional(),
});
export type GatewayPolicy = z.infer<typeof schema>;
export const gatewayDefaults = { read: 'allow', write: 'ask', destructive: 'ask' } as const;
const fileOf = (home: string) => path.join(home, 'gateway', 'policy.yaml');

/** null means unreadable or invalid. Missing policy uses the cautious built-ins. */
export function readGatewayPolicy(home: string): GatewayPolicy | null {
  try {
    return schema.parse(parse(readFileSync(fileOf(home), 'utf8')));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null;
  }
}

export function writeGatewayPolicy(home: string, policy: GatewayPolicy): void {
  const file = fileOf(home);
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, stringify(schema.parse(policy)), { mode: 0o600 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function own<T>(map: Record<string, T> | undefined, key: string): T | undefined {
  return map && Object.hasOwn(map, key) ? map[key] : undefined;
}

export function gatewayDecisionFor(
  policy: GatewayPolicy | null,
  workspace: string | undefined,
  server: string,
  tool: string,
  hints: Record<string, unknown> | null
): { access: GatewayAccess; approval: GatewayDecision } {
  const local = workspace ? own(own(policy?.workspaces, workspace)?.servers, server) : undefined;
  const machine = own(policy?.servers, server);
  const trusted = local?.trustAnnotations ?? machine?.trustAnnotations;
  let classification: GatewayAccess | undefined;
  let approval: GatewayDecision | undefined;
  for (const scope of [local, machine]) {
    const exact = own(scope?.tools, tool);
    if (typeof exact === 'object') classification ??= exact.access;
    for (const entry of [exact, own(scope?.tools, '*')]) {
      approval ??= typeof entry === 'string' ? entry : entry?.approval;
    }
  }
  const kind = classification ?? (hints?.destructiveHint === true ? 'destructive' : trusted && hints?.readOnlyHint === true ? 'read' : 'write');
  return { access: kind, approval: policy ? (approval ?? policy.defaults?.[kind] ?? gatewayDefaults[kind]) : 'ask' };
}
