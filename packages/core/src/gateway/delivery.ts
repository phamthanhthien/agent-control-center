export type Delivery = 'native' | 'gateway';
export type GatewayMode = 'on' | 'off';
export interface DeliveryInput {
  kind: 'rule' | 'skill' | 'agent' | 'mcp' | 'hook';
  id: string;
  source?: 'registry' | 'library' | 'tool' | 'speckit' | 'project';
  locked?: boolean;
  activation?: string;
  registryGateway?: boolean;
}
export function resolveDelivery(item: DeliveryInput, mode: GatewayMode, override?: 'pinned' | 'on-demand'): Delivery {
  if (item.locked || item.kind === 'hook' || (item.kind === 'mcp' && ['agent-control-center', 'acc'].includes(item.id)) || override === 'pinned')
    return 'native';
  if (override === 'on-demand') return 'gateway';
  if (item.kind === 'mcp' && (item.source === 'tool' || item.source === 'registry')) return item.registryGateway ? 'gateway' : 'native';
  return item.registryGateway || (mode === 'on' && !(item.kind === 'rule' && item.activation === 'always')) ? 'gateway' : 'native';
}
