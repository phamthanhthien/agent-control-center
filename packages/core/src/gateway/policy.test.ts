import { expect, it } from 'vitest';
import { gatewayDecisionFor, type GatewayPolicy } from './policy.js';

it('resolves exact and wildcard rules from workspace to machine to defaults', () => {
  const policy: GatewayPolicy = {
    servers: { s: { trustAnnotations: true, tools: { a: 'deny', '*': 'allow' } } },
    workspaces: { w: { servers: { s: { tools: { a: { access: 'destructive', approval: 'allow' }, '*': 'ask' } } } } },
  };
  const check = (ws: string, t: string) => gatewayDecisionFor(policy, ws, 's', t, { readOnlyHint: true });
  expect(check('w', 'a')).toEqual({ access: 'destructive', approval: 'allow' });
  expect(check('w', 'b').approval).toBe('ask');
  expect(check('other', 'a').approval).toBe('deny');
  expect(check('other', 'b')).toEqual({ access: 'read', approval: 'allow' });
  expect(gatewayDecisionFor({}, undefined, 's', 'a', { readOnlyHint: true })).toEqual({ access: 'write', approval: 'ask' });
  expect(gatewayDecisionFor(null, 'w', 's', 'a', { destructiveHint: true })).toEqual({ access: 'destructive', approval: 'ask' });
  expect(gatewayDecisionFor({}, undefined, 's', 'constructor', null)).toEqual({ access: 'write', approval: 'ask' });
});
