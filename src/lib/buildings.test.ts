import assert from 'node:assert/strict';
import test from 'node:test';
import {
  claimTierOf,
  facilityFunctionOf,
  facilityTypeOfName,
} from './buildings';

// Raw product row: [function_type, level, crafting_slots, storage_slots,
// cargo_slots, refining_slots, ..., concurrent_crafts_per_player (@11), ...]
function fn(level: number, slots: number): number[] {
  const row = new Array<number>(15).fill(0);
  row[1] = level;
  row[11] = slots;
  return row;
}

test('facilityTypeOfName matches quality-prefixed and bare names', () => {
  assert.equal(facilityTypeOfName('Simple Smelter'), 'Smelter');
  assert.equal(facilityTypeOfName('Flawless Tanning Tub'), 'Tanning Tub');
  assert.equal(facilityTypeOfName('Cask'), 'Cask');
  assert.equal(facilityTypeOfName('Peach Orchard'), 'Peach Orchard');
  assert.equal(facilityTypeOfName('Town Bank'), undefined);
  assert.equal(facilityTypeOfName('Storage Chest'), undefined);
});

test('facilityFunctionOf picks the highest-capacity function', () => {
  assert.deepEqual(
    facilityFunctionOf({ name: 'Simple Smelter', functions: [fn(2, 10), fn(3, 15)] }),
    { level: 3, slots: 15 },
  );
});

test('facilityFunctionOf ignores zero-capacity and out-of-range functions', () => {
  assert.equal(
    facilityFunctionOf({ name: 'Town Bank', functions: [fn(1, 0)] }),
    null,
  );
  assert.equal(facilityFunctionOf({ name: 'Cask' }), null);
  assert.equal(facilityFunctionOf({ name: 'Cask', functions: [fn(11, 50)] }), null);
});

test('claimTierOf reads the township/homestead tier', () => {
  const names = new Map<number, string>([
    [1, 'Starter Claim'],
    [2, 'Tier 2'],
    [3, 'Tier 3 Township'],
    [4, 'Tier 4 Township'],
    [5, 'Tier 5 Township'],
    [6, 'Tier 5 Homestead'],
    [7, 'T5 Township or Homestead'],
    [8, 'Tier 8'],
  ]);
  const nameOf = (id: number) => names.get(id);
  assert.deepEqual(claimTierOf([1, 2, 3, 4, 5, 8], nameOf), {
    tier: 5,
    kind: 'Township',
  });
  assert.deepEqual(claimTierOf([1, 6, 7], nameOf), { tier: 5, kind: 'Homestead' });
  assert.deepEqual(claimTierOf([1, 2], nameOf), { tier: 2, kind: 'Starter' });
  assert.deepEqual(claimTierOf([], nameOf), { tier: 1, kind: null });
});
