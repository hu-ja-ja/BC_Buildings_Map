import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type Claim,
  type Recipe,
  type RecipesData,
} from './facilities';
import {
  aggregateCapacity,
  capacityRows,
  eligibleFacilities,
} from './capacity';

function recipe(
  name: string,
  inputTotal: number,
  outputTotal: number,
  primaryInputTotal = inputTotal,
): Recipe {
  return {
    name,
    inputTotal,
    primaryInputTotal,
    primaryInputName: 'Primary',
    outputTotal,
    inputs: [],
    outputs: [],
    recipeId: 0,
  };
}

const recipes: RecipesData = {
  source: 'brico.app',
  dataVersion: 'test',
  types: {
    Smelter: {
      '1': recipe('Smelt T1', 2, 1),
      '3': recipe('Smelt T3', 3, 1),
    },
    Kiln: {
      '1': recipe('Bake T1', 2, 1),
    },
    Loom: {},
    'Tanning Tub': {},
    Oven: {},
    Cask: {},
  },
};

const claim: Claim = {
  id: '1',
  name: 'Test Claim',
  regionId: 1,
  regionName: 'Test',
  tier: 3,
  kind: null,
  x: 100,
  y: 100,
  facilities: {
    Smelter: {
      '2': { count: 2, slots: 20 },
      '4': { count: 1, slots: 20 },
    },
    Kiln: {
      '1': { count: 1, slots: 10 },
    },
  },
};

test('eligible facilities include the selected tier and above', () => {
  assert.deepEqual(eligibleFacilities(claim, 'Smelter', 1), {
    count: 3,
    slots: 40,
    maxTier: 4,
  });
  assert.deepEqual(eligibleFacilities(claim, 'Smelter', 3), {
    count: 1,
    slots: 20,
    maxTier: 4,
  });
});

test('capacity multiplies eligible slots by the tier recipe', () => {
  const rows = capacityRows(claim, 'Smelter', recipes);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    tier: 1,
    count: 3,
    slots: 40,
    recipe: recipes.types.Smelter!['1'],
    input: 80,
    output: 40,
  });
  assert.deepEqual(rows[1], {
    tier: 3,
    count: 1,
    slots: 20,
    recipe: recipes.types.Smelter!['3'],
    input: 60,
    output: 20,
  });
});

test('only the primary input is counted, not tannin or fuel', () => {
  const tubClaim: Claim = {
    ...claim,
    facilities: {
      'Tanning Tub': {
        '4': { count: 1, slots: 20 },
      },
    },
  };
  const tubRecipes: RecipesData = {
    ...recipes,
    types: {
      ...recipes.types,
      'Tanning Tub': {
        '1': recipe('Tan T1', 2, 1, 1),
        // Full recipe consumes pelt 2 + tannin 1; only pelt 2 is counted.
        '4': recipe('Tan T4', 3, 1, 2),
      },
    },
  };

  assert.deepEqual(capacityRows(tubClaim, 'Tanning Tub', tubRecipes), [
    {
      tier: 1,
      count: 1,
      slots: 20,
      recipe: tubRecipes.types['Tanning Tub']!['1'],
      input: 20,
      output: 20,
    },
    {
      tier: 4,
      count: 1,
      slots: 20,
      recipe: tubRecipes.types['Tanning Tub']!['4'],
      input: 40,
      output: 20,
    },
  ]);
});

test('empty claims produce no capacity rows', () => {
  const empty: Claim = { ...claim, facilities: {} };
  assert.deepEqual(capacityRows(empty, 'Smelter', recipes), []);
  assert.deepEqual(eligibleFacilities(empty, 'Smelter', 1), {
    count: 0,
    slots: 0,
    maxTier: 0,
  });
});

test('aggregate multiplies every recipe material by the summed slots', () => {
  const materialRecipes: RecipesData = {
    ...recipes,
    types: {
      ...recipes.types,
      Smelter: {
        '1': {
          ...recipe('Smelt T1', 2, 2),
          inputs: [
            { name: 'Ore', qty: 1 },
            { name: 'Wood', qty: 1 },
          ],
          outputs: [{ name: 'Bar', qty: 2 }],
        },
      },
    },
  };
  const second: Claim = {
    ...claim,
    id: '2',
    name: 'Second Claim',
    facilities: {
      Smelter: { '1': { count: 1, slots: 10 } },
    },
  };

  const total = aggregateCapacity([claim, second], 'Smelter', 1, materialRecipes);
  assert.ok(total);
  assert.equal(total.count, 4);
  assert.equal(total.slots, 50);
  assert.deepEqual(total.inputs, [
    { name: 'Ore', qty: 50 },
    { name: 'Wood', qty: 50 },
  ]);
  assert.deepEqual(total.outputs, [{ name: 'Bar', qty: 100 }]);
});

test('aggregate returns null when the selected tier has no recipe', () => {
  assert.equal(aggregateCapacity([claim], 'Smelter', 2, recipes), null);
});
