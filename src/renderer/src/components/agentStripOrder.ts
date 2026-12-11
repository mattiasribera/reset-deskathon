// Order of the bottom agent strip: GOD first, then who is working now (newest
// start closest to GOD), then who worked recently, and the sleeping rest last,
// folded away by the strip. Pure, so the node tests drive it directly.

export interface AgentLike {
  id: string;
  isGod?: boolean;
  ptyId?: string;
  status?: string;
}

export interface SlotOccupantLike { identity: string; since: string }

/** Statuses that mean the agent is doing something right now. */
const BUSY = new Set(['thinking', 'working', 'waiting', 'blocked', 'compacting', 'looping', 'typing']);

/** How long a finished agent still counts as "recently active". */
export const RECENT_MS = 10 * 60 * 1000;

export interface StripGroups<T> {
  god: T[];
  working: T[];
  recent: T[];
  sleeping: T[];
}

/**
 * @param occupants  slot holders from reset.slots (web console); empty elsewhere.
 * @param lastActive identity → epoch ms of its last activity (slot taken or released).
 * @param hasSlots   true when slot data exists (web console): then only slot
 *                   holders are working. Without it, a busy status or a live
 *                   terminal is the best signal there is.
 */
export function groupAgents<T extends AgentLike>(
  agents: T[],
  occupants: SlotOccupantLike[],
  lastActive: Record<string, number>,
  now: number,
  hasSlots: boolean
): StripGroups<T> {
  const since = new Map(occupants.map((o) => [o.identity, Date.parse(o.since) || 0]));
  const groups: StripGroups<T> = { god: [], working: [], recent: [], sleeping: [] };
  for (const a of agents) {
    if (a.isGod) { groups.god.push(a); continue; }
    // With slot data, holding a slot is the only proof of work: card statuses can
    // be stale, and a sleeping identity may keep an idle terminal.
    const busy = hasSlots
      ? since.has(a.id)
      : (a.status !== undefined && BUSY.has(a.status)) || Boolean(a.ptyId);
    if (busy) groups.working.push(a);
    else if ((lastActive[a.id] ?? 0) > now - RECENT_MS) groups.recent.push(a);
    else groups.sleeping.push(a);
  }
  const key = (a: T): number => Math.max(since.get(a.id) ?? 0, lastActive[a.id] ?? 0);
  // Newest first: the most recently started sits right next to GOD.
  groups.working.sort((x, y) => key(y) - key(x));
  groups.recent.sort((x, y) => key(y) - key(x));
  return groups;
}
