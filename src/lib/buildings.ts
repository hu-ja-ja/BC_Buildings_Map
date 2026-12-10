import {
  FACILITY_TYPES,
  type FacilityType,
  type SettlementKind,
} from './facilities';

/** Row shape of `building_desc` as delivered over the v1.json wire. */
export interface BuildingDescRow {
  name: string;
  // Raw product rows: [function_type, level, crafting_slots, ..., concurrent_crafts_per_player (index 11), ...]
  functions?: unknown[][];
}

export function facilityTypeOfName(name: string): FacilityType | undefined {
  // Descriptions are "<quality> <type>" (e.g. "Simple Smelter") or the bare
  // type name ("Cask"); match on the suffix.
  return FACILITY_TYPES.find((type) => name === type || name.endsWith(` ${type}`));
}

export interface FacilityFunctionInfo {
  level: number;
  slots: number;
}

export function facilityFunctionOf(desc: BuildingDescRow): FacilityFunctionInfo | null {
  let best: FacilityFunctionInfo | null = null;
  for (const fn of desc.functions ?? []) {
    if (!Array.isArray(fn)) continue;
    const level = fn[1];
    const slots = fn[11];
    if (typeof level !== 'number' || !Number.isInteger(level)) continue;
    if (level < 1 || level > 10) continue;
    if (typeof slots !== 'number' || !(slots > 0)) continue;
    if (!best || slots > best.slots) best = { level, slots };
  }
  return best;
}

const SETTLEMENT_RE = /^Tier (\d+) (Township|Homestead)$/;

/**
 * Settlement tier from the learned claim techs. The Township/Homestead
 * upgrade tech defines the tier; a claim that only learned `Starter Claim`
 * is tier 2, anything else is tier 1. The `T3 Township or Homestead` gate
 * techs are excluded by the anchored pattern. Verified against live 1.0 data
 * for every claim sampled in region 7.
 */
export function claimTierOf(
  learned: readonly number[],
  nameOf: (techId: number) => string | undefined,
): { tier: number; kind: SettlementKind | null } {
  let best = 0;
  let kind: SettlementKind | null = null;
  let starter = false;
  for (const id of learned) {
    const name = nameOf(id);
    if (!name) continue;
    if (name === 'Starter Claim') starter = true;
    const match = SETTLEMENT_RE.exec(name);
    if (match) {
      const tier = Number(match[1]);
      if (tier > best) {
        best = tier;
        kind = match[2] as SettlementKind;
      }
    }
  }
  if (kind) return { tier: best, kind };
  return starter ? { tier: 2, kind: 'Starter' } : { tier: 1, kind: null };
}
