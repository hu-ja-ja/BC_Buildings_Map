import { readFile, writeFile } from 'node:fs/promises';

interface RecipeRecord {
  name: string;
  inputTotal: number;
  outputTotal: number;
  inputs: Array<{ name: string; qty: number }>;
  outputs: Array<{ name: string; qty: number }>;
  recipeId: number;
  primaryInputTotal?: number;
  primaryInputName?: string;
}

interface RecipesFile {
  source: string;
  dataVersion: string;
  types: Record<string, Record<string, RecipeRecord>>;
}

const PATH = 'src/data/recipes.json';
const data = JSON.parse(await readFile(PATH, 'utf8')) as RecipesFile;

// The refined item itself, not fuel or reagents such as tannin, wood,
// construction packs or binding ash.
const PRIMARY_MATCHERS: Record<string, RegExp> = {
  Smelter: /Ore Concentrate/i,
  Kiln: /Unfired/i,
  Loom: /Spool Of Thread/i,
  'Tanning Tub': /Cleaned Pelt/i,
  Oven: /Dough/i,
  Cask: /Aidunno/i,
};

let updated = 0;
for (const [type, tiers] of Object.entries(data.types)) {
  const matcher = PRIMARY_MATCHERS[type];
  for (const recipe of Object.values(tiers)) {
    const matched = matcher
      ? recipe.inputs.filter((item) => matcher.test(item.name))
      : [];
    if (matched.length === 0) {
      throw new Error(`${type} / ${recipe.name}: primary input not matched`);
    }
    recipe.primaryInputTotal = matched.reduce((sum, item) => sum + item.qty, 0);
    recipe.primaryInputName = matched.map((item) => item.name).join(', ');
    updated += 1;
  }
}

await writeFile(PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
console.log(`Added primary input fields to ${updated} recipes`);
