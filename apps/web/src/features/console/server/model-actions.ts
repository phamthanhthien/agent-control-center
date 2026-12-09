'use server';

import { AGENTS } from '@acc/acp';
import { acpEnabled } from '@acc/cli';
import { assertLocalRequest } from '@/lib/server/local';
import { readEnabledAgents } from '@/lib/server/enabled-agents';
import { sharedModelCache, type ModelsAnswer } from './model-probe';

/**
 * The models an agent offers, for the model picker of the start form. It answers from a 24 hour cache; `refresh` asks the agent
 * again. The probe has a short timeout, never touches a repository and never fails the form: an error is an empty answer with
 * `failed` set, and the form keeps the models of past sessions.
 */
export async function loadAgentModels(agent: string, refresh = false): Promise<ModelsAnswer> {
  await assertLocalRequest();
  const none: ModelsAnswer = { models: [], at: 0, failed: true };
  if (typeof agent !== 'string' || !acpEnabled()) return none;
  const spec = AGENTS[agent];
  if (!spec || !readEnabledAgents().includes(spec.target)) return none;
  return sharedModelCache().get(agent, { refresh: refresh === true });
}
