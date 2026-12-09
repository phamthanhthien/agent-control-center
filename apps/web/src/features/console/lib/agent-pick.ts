/* Which agent a message goes to, and whether the composer may send. Pure, so the rules have tests. The server decides again
 * (`sendAgentPrompt` routes the same `@agent` itself); this only tells the person what will happen before they press Send. */

/** The agent named by an `@agent` at the very start of the text, when it is one of `ids`. */
export function leadingMention(text: string, ids: readonly string[]): string | null {
  const hit = /^\s*@([A-Za-z][\w-]*)(?=$|[\s:,])/.exec(text);
  const name = hit?.[1]?.toLowerCase();
  return name && ids.includes(name) ? name : null;
}

/** Mention first, then what the person picked for this session, then the agent that answered last. */
export function chooseAgent(input: {
  mention: string | null;
  saved: string;
  last: string | null;
  participants: readonly string[];
  startable: readonly string[];
}): string {
  const usable = new Set([...input.startable, ...input.participants]);
  if (input.mention) return input.mention;
  if (input.saved && usable.has(input.saved)) return input.saved;
  if (input.last && usable.has(input.last)) return input.last;
  return input.participants[0] ?? input.startable[0] ?? '';
}

export type ComposerState = 'ready' | 'working' | 'queued' | 'waiting' | 'off';

/**
 * `ready`: send now. `working`: the chosen agent is on a message. `queued`: its message waits for another agent. `waiting`: an
 * approval card needs an answer. `off`: this server does not run the session, or it ended.
 */
export function composerState(input: {
  hosted: boolean;
  live: boolean;
  agentWorking: boolean;
  agentQueued: boolean;
  waitingCard: boolean;
  agentLive: boolean;
}): ComposerState {
  if (!input.hosted || !input.live) return 'off';
  if (input.waitingCard && input.agentWorking) return 'waiting';
  if (input.agentWorking) return 'working';
  if (input.agentQueued) return 'queued';
  return 'ready';
}
