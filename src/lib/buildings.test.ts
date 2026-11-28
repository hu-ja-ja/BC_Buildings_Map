import assert from 'node:assert/strict';
import test from 'node:test';
import { extractFacilities, type Building } from './buildings';

function building(
  type: string | null,
  functions: Building['functions'],
): Building {
  return { buildingTypeName: type, functions };
}

test('extractFacilities picks the highest-capacity function and aggregates by tier', () => {
  const buildings: Building[] = [
    building('Smelter', [
      { level: 2, concurrent_crafts_per_player: 10 },
      { level: 1, concurrent_crafts_per_player: 5 },
    ]),
    building('Smelter', [{ level: 2, concurrent_crafts_per_player: 10 }]),
    building('Kiln', [{ level: 3, concurrent_crafts_per_player: 20 }]),
    building('Unknown', [{ level: 2, concurrent_crafts_per_player: 10 }]),
    building('Orchard', [{ level: 3, concurrent_crafts_per_player: 1 }]),
    building('Loom', null),
    building('Loom', [{ level: 0, concurrent_crafts_per_player: 10 }]),
    building('Loom', [{ level: 11, concurrent_crafts_per_player: 10 }]),
    building(null, [{ level: 2, concurrent_crafts_per_player: 10 }]),
  ];

  assert.deepEqual(extractFacilities(buildings), {
    Smelter: { '2': { count: 2, slots: 20 } },
    Kiln: { '3': { count: 1, slots: 20 } },
    'Peach Orchard': { '3': { count: 1, slots: 1 } },
  });
});

test('extractFacilities ignores functions that cannot craft concurrently', () => {
  assert.deepEqual(
    extractFacilities([
      building('Oven', [{ level: 1, concurrent_crafts_per_player: 0 }]),
    ]),
    {},
  );
});
