import {
  type Claim,
  type FacilityType,
  type Recipe,
  type RecipeItem,
  type RecipesData,
} from './facilities';

export interface EligibleFacilities {
  count: number;
  slots: number;
  maxTier: number;
}

export interface CapacityRow {
  tier: number;
  count: number;
  slots: number;
  recipe: Recipe;
  input: number;
  output: number;
}

export interface AggregateMaterial {
  name: string;
  qty: number;
}

export interface AggregateCapacity {
  count: number;
  slots: number;
  recipe: Recipe;
  inputs: AggregateMaterial[];
  outputs: AggregateMaterial[];
}

/**
 * Facilities of `type` whose tier is at least `minTier`.
 * A T3 item can be refined at a T3 or higher station.
 */
export function eligibleFacilities(
  claim: Claim,
  type: FacilityType,
  minTier: number,
): EligibleFacilities {
  let count = 0;
  let slots = 0;
  let maxTier = 0;
  for (const [tierKey, data] of Object.entries(claim.facilities[type] ?? {})) {
    const tier = Number(tierKey);
    if (tier < minTier) continue;
    count += data.count;
    slots += data.slots;
    if (tier > maxTier) maxTier = tier;
  }
  return { count, slots, maxTier };
}

/**
 * Capacity per input item tier. Rows are independent maximums:
 * the station slots are shared between tiers, so do not add rows together.
 *
 * `slots` is the station's concurrent craft capacity
 * (concurrent_crafts_per_player), not the internal refining slot buffer.
 * `input` counts the primary refined item only; tannin, wood, construction
 * packs and other reagents are excluded.
 */
export function capacityRows(
  claim: Claim,
  type: FacilityType,
  recipes: RecipesData,
): CapacityRow[] {
  const rows: CapacityRow[] = [];
  for (let tier = 1; tier <= 10; tier++) {
    const recipe = recipes.types[type]?.[String(tier)];
    if (!recipe) continue;
    const eligible = eligibleFacilities(claim, type, tier);
    if (eligible.slots === 0) continue;
    rows.push({
      tier,
      count: eligible.count,
      slots: eligible.slots,
      recipe,
      input: eligible.slots * recipe.primaryInputTotal,
      output: eligible.slots * recipe.outputTotal,
    });
  }
  return rows;
}

function scaleItems(items: RecipeItem[], slots: number): AggregateMaterial[] {
  const totals = new Map<string, number>();
  for (const item of items) {
    totals.set(item.name, (totals.get(item.name) ?? 0) + item.qty * slots);
  }
  return [...totals.entries()].map(([name, qty]) => ({ name, qty }));
}

/**
 * Combines the selected tier's recipe across several claims.
 * Materials are the full recipe list (reagents included) times the summed
 * eligible slots, so the result is an independent maximum like a single
 * claim's capacity row.
 */
export function aggregateCapacity(
  claims: Claim[],
  type: FacilityType,
  tier: number,
  recipes: RecipesData,
): AggregateCapacity | null {
  const recipe = recipes.types[type]?.[String(tier)];
  if (!recipe) return null;

  let count = 0;
  let slots = 0;
  for (const claim of claims) {
    const eligible = eligibleFacilities(claim, type, tier);
    count += eligible.count;
    slots += eligible.slots;
  }

  return {
    count,
    slots,
    recipe,
    inputs: scaleItems(recipe.inputs, slots),
    outputs: scaleItems(recipe.outputs, slots),
  };
}
