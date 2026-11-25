export const FACILITY_TYPES = [
  'Smelter',
  'Kiln',
  'Loom',
  'Tanning Tub',
  'Oven',
  'Cask',
] as const;

export type FacilityType = (typeof FACILITY_TYPES)[number];
export type FacilitySelection = FacilityType | 'all';

export interface FacilityTierData {
  count: number;
  slots: number;
}

export type ClaimFacilities = Partial<
  Record<FacilityType, Record<string, FacilityTierData>>
>;

export interface Claim {
  id: string;
  name: string;
  regionId: number;
  regionName: string;
  tier: number;
  x: number;
  y: number;
  facilities: ClaimFacilities;
}

export interface ClaimsData {
  source: string;
  generatedAt: string;
  claims: Claim[];
}

export interface RecipeItem {
  name: string;
  qty: number;
}

export interface Recipe {
  name: string;
  inputTotal: number;
  primaryInputTotal: number;
  primaryInputName: string;
  outputTotal: number;
  inputs: RecipeItem[];
  outputs: RecipeItem[];
  recipeId: number;
}

export interface RecipesData {
  source: string;
  dataVersion: string;
  types: Record<FacilityType, Record<string, Recipe>>;
}

export const FACILITY_LABELS: Record<
  FacilityType,
  { en: string; ja: string }
> = {
  Smelter: { en: 'Smelter', ja: '製錬炉' },
  Kiln: { en: 'Kiln', ja: '窯' },
  Loom: { en: 'Loom', ja: '織機' },
  'Tanning Tub': { en: 'Tanning Tub', ja: 'なめし槽' },
  Oven: { en: 'Oven', ja: 'オーブン' },
  Cask: { en: 'Cask', ja: '樽' },
};

// T1 gray -> T10 gold. Bright enough for the dark satellite map.
export const TIER_COLORS = [
  0x8b95a5, 0x64b878, 0x45b8a8, 0x4b9be8, 0x6f7ce8, 0xa06fe8, 0xd76bc4, 0xe8894f,
  0xe05c5c, 0xe8c34f,
] as const;

export function tierColor(tier: number): number {
  const i = Math.min(TIER_COLORS.length - 1, Math.max(0, tier - 1));
  return TIER_COLORS[i];
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('ja-JP').format(value);
}

export function facilityLabel(type: FacilitySelection): string {
  if (type === 'all') return '全設備';
  return FACILITY_LABELS[type].en;
}

export function facilityJapaneseLabel(type: FacilityType): string {
  return FACILITY_LABELS[type].ja;
}

export function facilityTiers(claim: Claim, type: FacilityType): Array<[number, FacilityTierData]> {
  const tiers = claim.facilities[type] ?? {};
  return Object.entries(tiers)
    .map(([tier, data]) => [Number(tier), data] as [number, FacilityTierData])
    .sort((a, b) => a[0] - b[0]);
}

export function facilityTotal(claim: Claim, type: FacilityType): number {
  return facilityTiers(claim, type).reduce((sum, [, data]) => sum + data.count, 0);
}
