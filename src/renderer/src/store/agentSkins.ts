// Store bridge for per-agent skins (see scene/office/agentSkins.ts).
//
// The store always holds a character: agents that never chose one carry the
// default (Jim). So the default counts as "no choice" here and is replaced by
// a skin of their own; any other character is an explicit pick and wins.

import { assignAgentSkins, type SkinKey } from '@/scene/office/agentSkins';
import { DEFAULT_CHARACTER } from '@/scene/office/castRoster';
import { useStore, type Agent } from './store';

let lastAgents: Agent[] | null = null;
let lastSkins: Record<string, SkinKey> = {};

/** Skins for the given roster, memoized on the array identity. */
export function skinsForAgents(agents: Agent[]): Record<string, SkinKey> {
  if (agents === lastAgents) return lastSkins;
  lastSkins = assignAgentSkins(agents.map((a) => ({
    id: a.id,
    isGod: a.isGod,
    archived: a.archived,
    character: a.character === DEFAULT_CHARACTER ? undefined : a.character,
  })));
  lastAgents = agents;
  return lastSkins;
}

/** The skin to draw for one agent: its assigned skin, else its own character. */
export function skinForAgent(agent: Pick<Agent, 'id' | 'character'>, agents: Agent[] = useStore.getState().agents): SkinKey {
  return skinsForAgents(agents)[agent.id] ?? agent.character;
}

/** React hook: the skin for an agent id (falls back to `fallback`). */
export function useAgentSkin(agentId: string | undefined, fallback: SkinKey): SkinKey {
  return useStore((s) => (agentId ? skinsForAgents(s.agents)[agentId] : undefined) ?? fallback);
}
