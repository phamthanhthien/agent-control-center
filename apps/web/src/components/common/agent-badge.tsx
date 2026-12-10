import { Badge } from '@acc/ui/components/badge';
import { Icon } from '@/components/common/icon';
import { toolInfo } from '@/components/common/sessions-common';
import { targetOfAgent } from '@/lib/agents';

/**
 * Who answered: the agent's icon and name, and its model when it has one. Any agent id works: the name and icon come from the
 * same table the Sessions list uses, and an id it does not know is shown as it is.
 */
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
          <span className="sr-only">model</span>
        </>
      ) : null}
    </Badge>
  );
}
