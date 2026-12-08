/**
 * Quick mention: a message that starts with `@kiro`, `@cursor` ... goes to that agent. The mention is removed from the text.
 * A name that is not one of the given agents (`@types/node`, a person) is plain text and the message goes to the agent the
 * picker shows. Pure.
 */
export interface Routed {
  /** The agent the mention names. Absent when the message has no mention of a known agent. */
  agent?: string;
  /** The message without the mention. Empty when the person wrote only the mention. */
  text: string;
}

export function routeMention(input: string, agents: readonly string[], aliases: Record<string, string> = {}): Routed {
  const hit = /^\s*@([A-Za-z][\w-]*)(?=$|[\s:,])[:,]?[ \t]*/.exec(input);
  if (!hit) return { text: input };
  const name = hit[1]!.toLowerCase();
  const agent = agents.includes(name) ? name : aliases[name] && agents.includes(aliases[name]!) ? aliases[name] : undefined;
  if (!agent) return { text: input };
  return {
    agent,
    text: input
      .slice(hit[0].length)
      .replace(/^[ \t]*\r?\n?/, '')
      .trimEnd(),
  };
}
