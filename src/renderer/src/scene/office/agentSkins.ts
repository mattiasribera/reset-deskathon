// Per-agent skins: every active agent gets a look no other agent shares.
//
// A skin key is a cast character name (`'pam'`) or a recolored variant of one
// (`'pam~2'`: same face and hair, clothes shifted to another hue — see
// portraitArt.ts). Pure (no pixi/DOM) so node tests can load it.

import { OFFICE_CAST, DEFAULT_CHARACTER, type OfficeCharacterName } from './castRoster';

export type SkinKey = string;

/** Cast characters in pool order (variant 0 of each comes before any variant 1). */
export const BASE_SKINS: OfficeCharacterName[] = OFFICE_CAST.map((c) => c.name);

export interface SkinAgent {
  id: string;
  isGod?: boolean;
  archived?: boolean;
  /** An explicitly chosen character; absent means "pick one for me". */
  character?: string;
}

export function skinKey(base: OfficeCharacterName, variant: number): SkinKey {
  return variant > 0 ? `${base}~${variant}` : base;
}

/** Split a skin key; unknown bases fall back to the default character. */
export function parseSkin(key: string | undefined): { base: OfficeCharacterName; variant: number } {
  const [rawBase, rawVariant] = (key ?? '').split('~');
  const base = (BASE_SKINS as string[]).includes(rawBase) ? (rawBase as OfficeCharacterName) : DEFAULT_CHARACTER;
  const n = Number(rawVariant);
  const variant = Number.isInteger(n) && n > 0 ? n : 0;
  return { base, variant };
}

function isKnownSkin(key: string | undefined): key is string {
  if (!key) return false;
  const [rawBase] = key.split('~');
  return (BASE_SKINS as string[]).includes(rawBase);
}

/**
 * Give every active (non-archived) agent a distinct skin. Agents with an
 * explicit, known character keep it, and that skin is taken out of the pool.
 * The rest are served in order — GOD first, then by id — from the pool: every
 * cast character, then every character's first recolor, then the second…
 * Same agents in, same skins out, whatever the input order.
 */
export function assignAgentSkins(agents: SkinAgent[]): Record<string, SkinKey> {
  const active = agents.filter((a) => !a.archived);
  const skins: Record<string, SkinKey> = {};
  const taken = new Set<SkinKey>();
  for (const a of active) {
    if (isKnownSkin(a.character)) {
      const { base, variant } = parseSkin(a.character);
      const key = skinKey(base, variant);
      skins[a.id] = key;
      taken.add(key);
    }
  }
  const pending = active
    .filter((a) => skins[a.id] === undefined)
    .sort((a, b) => (a.isGod === b.isGod ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.isGod ? -1 : 1));
  let slot = 0;
  for (const a of pending) {
    let key: SkinKey;
    do {
      key = skinKey(BASE_SKINS[slot % BASE_SKINS.length], Math.floor(slot / BASE_SKINS.length));
      slot++;
    } while (taken.has(key));
    skins[a.id] = key;
    taken.add(key);
  }
  return skins;
}
