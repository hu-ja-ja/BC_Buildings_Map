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

// Brico's Toolbox "BitCraft Tier Colors" (light theme): UI text and chips.
// https://github.com/BitCraftToolBox/brico/blob/0b77f4d/frontend/src/app.css
export const TIER_COLORS = [
  0x868d98, 0xaf8162, 0x7d966a, 0x788cbe, 0xab7bb2, 0xcc6672, 0xd6ac43, 0x78baba,
  0x4d505b, 0xa9bbc6,
] as const;

// Brico's dark theme: marker fills on the dark map.
export const MAP_TIER_COLORS = [
  0x636a74, 0x875f45, 0x5c6f4d, 0x49619c, 0x814f87, 0x983a44, 0x947014, 0x538484,
  0x464953, 0x97afbe,
] as const;

// Brico's T9 is a very dark gray (#4D505B), too dark for text on the panel.
const TIER_TEXT_OVERRIDES: Partial<Record<number, string>> = {
  9: '#94969D',
};

export function tierColor(tier: number): number {
  const i = Math.min(TIER_COLORS.length - 1, Math.max(0, tier - 1));
  return TIER_COLORS[i];
}

export function mapTierColor(tier: number): number {
  const i = Math.min(MAP_TIER_COLORS.length - 1, Math.max(0, tier - 1));
  return MAP_TIER_COLORS[i];
}

export function tierColorCss(tier: number): string {
  return `#${tierColor(tier).toString(16).padStart(6, '0')}`;
}

function srgbChannel(value: number): number {
  const channel = value / 255;
  return channel <= 0.03928
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}

export function tierContrastColorCss(tier: number): string {
  const color = tierColor(tier);
  const luminance =
    0.2126 * srgbChannel((color >> 16) & 0xff) +
    0.7152 * srgbChannel((color >> 8) & 0xff) +
    0.0722 * srgbChannel(color & 0xff);
  const black = (luminance + 0.05) / 0.05;
  const white = 1.05 / (luminance + 0.05);
  return black >= white ? '#000000' : '#ffffff';
}

export function tierTextColorCss(tier: number): string {
  return TIER_TEXT_OVERRIDES[tier] ?? tierColorCss(tier);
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
