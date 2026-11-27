import {
  FACILITY_TYPES,
  type ClaimFacilities,
  type FacilityType,
} from './facilities';

export interface BuildingFunction {
  level: number;
  concurrent_crafts_per_player: number;
}

export interface Building {
  buildingTypeName: string | null;
  functions: BuildingFunction[] | null;
}

function isFacilityType(value: string): value is FacilityType {
  return (FACILITY_TYPES as readonly string[]).includes(value);
}

export function extractFacilities(buildings: Building[]): ClaimFacilities {
  const facilities: ClaimFacilities = {};
  for (const building of buildings) {
    const type = building.buildingTypeName;
    if (!type || !isFacilityType(type)) continue;
    const fn = (building.functions ?? [])
      .filter((f) => f.concurrent_crafts_per_player > 0)
      .sort((a, b) => b.concurrent_crafts_per_player - a.concurrent_crafts_per_player)[0];
    if (!fn) continue;
    const tier = fn.level;
    if (!Number.isInteger(tier) || tier < 1 || tier > 10) continue;
    const perType = (facilities[type] ??= {});
    const perTier = (perType[String(tier)] ??= { count: 0, slots: 0 });
    perTier.count += 1;
    perTier.slots += fn.concurrent_crafts_per_player;
  }
  return facilities;
}
