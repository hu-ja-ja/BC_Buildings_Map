import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type Claim,
  type Recipe,
  type RecipesData,
  claimTierLabel,
  selectableFacilityTiers,
} from './facilities';

const recipe = { name: 'Test' } as Recipe;

const recipes: RecipesData = {
  source: 'test',
  dataVersion: 'test',
  types: {
    Smelter: { '3': recipe, '1': recipe },
    Oven: { '1': recipe },
  },
};

function claim(facilities: Claim['facilities']): Claim {
  return {
    id: '1',
    name: 'Test',
    regionId: 1,
    regionName: 'Test',
    tier: 1,
    kind: null,
    x: 0,
    y: 0,
    facilities,
  };
}

const claims = [
  claim({
    Apiary: { '1': { count: 1, slots: 1 } },
    'Peach Orchard': { '3': { count: 1, slots: 1 } },
  }),
];

test('refining facilities offer only the tiers that have a recipe', () => {
  assert.deepEqual(selectableFacilityTiers('Smelter', claims, recipes), [1, 3]);
  assert.deepEqual(selectableFacilityTiers('Oven', claims, recipes), [1]);
});

test('facilities without recipes fall back to their building levels', () => {
  assert.deepEqual(selectableFacilityTiers('Apiary', claims, recipes), [1]);
  assert.deepEqual(selectableFacilityTiers('Peach Orchard', claims, recipes), [1, 2, 3]);
  assert.deepEqual(selectableFacilityTiers('Animal Hutch', claims, recipes), [1]);
});

test('claimTierLabel prefixes township/homestead kinds', () => {
  assert.equal(
    claimTierLabel({ ...claims[0], tier: 6, kind: 'Township' }),
    'Township T6',
  );
  assert.equal(
    claimTierLabel({ ...claims[0], tier: 4, kind: 'Homestead' }),
    'Homestead T4',
  );
  assert.equal(claimTierLabel(claims[0]), 'T1');
});
