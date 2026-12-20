import { expect, it } from 'vitest';
import { resolveDelivery, type DeliveryInput } from './delivery.js';
it('keeps required infrastructure native and applies overrides before workspace defaults', () => {
  const fixed: DeliveryInput[] = [
    { kind: 'rule', locked: true, id: 'locked' },
    { kind: 'mcp', id: 'agent-control-center' },
    { kind: 'hook', id: 'start' },
  ];
  for (const input of fixed) expect(resolveDelivery(input, 'on', 'on-demand')).toBe('native');
  for (const kind of ['skill', 'rule', 'agent', 'mcp'] as const) {
    const item = { kind, id: 'sample' };
    expect(resolveDelivery(item, 'off')).toBe('native');
    expect(resolveDelivery(item, 'on')).toBe('gateway');
    expect(resolveDelivery(item, 'on', 'pinned')).toBe('native');
    expect(resolveDelivery(item, 'off', 'on-demand')).toBe('gateway');
  }
  expect(resolveDelivery({ kind: 'rule', id: 'a', activation: 'always' }, 'on')).toBe('native');
  expect(resolveDelivery({ kind: 'mcp', id: 'a', source: 'tool', registryGateway: false }, 'on')).toBe('native');
  expect(resolveDelivery({ kind: 'mcp', id: 'a', source: 'tool', registryGateway: true }, 'off')).toBe('gateway');
});
