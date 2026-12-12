import { Icon } from '@/components/common/Icon';
import { Badge } from '@/components/ui/badge';
import { targetOfAgent, toolInfo } from '@/lib/agents';
import { cn } from '@/lib/utils';

export function AgentIcon({ agent, className }: { agent: string; className?: string }) {
  const [, icon] = toolInfo(targetOfAgent(agent));
  return <Icon n={icon} className={cn('shrink-0', className)} />;
}

/** Who answered: the agent's icon and name, and its model when it has one (apps/web `AgentBadge`). */
export function AgentBadge({ agent, model, className }: { agent: string; model?: string | null; className?: string }) {
  const [label, icon] = toolInfo(targetOfAgent(agent));
  return (
    <Badge variant="tag" className={className} data-agent={agent}>
      <Icon n={icon} />
      {label}
      {model ? (
        <>
          <span className="text-muted-foreground" aria-hidden>
            ·
          </span>
          <span className="mono font-normal text-muted-foreground" title={model}>
            {model}
          </span>
        </>
      ) : null}
    </Badge>
  );
}
