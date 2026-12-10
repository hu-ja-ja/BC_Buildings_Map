# BC Buildings Map

A static web map of BitCraft Online claims, showing the number of passive
crafting facilities per claim and the refining capacity before/after input.

The map uses [Hex Map](https://maps.trinit.is) by trinit.is. Claim and building
data comes from the public BitCraft relay mirror at
[relay.bitcraftsync.app](https://relay.bitcraftsync.app). Representative refining
recipes come from [Brico's Toolbox](https://brico.app).

Not affiliated with Clockwork Labs.

## What is counted

Passive crafting facilities only:

- Smelter
- Kiln
- Loom
- Tanning Tub
- Oven
- Cask
- Apiary
- Peach Orchard
- Animal Hutch

Grinder is excluded because the current data has no passive recipes for it.
Walls, ornaments, storage, trade buildings and other structures are not counted.

Apiary, Peach Orchard and Animal Hutch have no refining recipe, so they are
shown with their count and concurrent craft slots only.

A facility of tier T can process an input item of tier T or lower. The map
filters facilities with `facility tier >= selected input tier`. The input tier
selector offers only the tiers that exist for the selected facility type
(recipes for refining facilities, building levels otherwise), so Oven and Cask
offer T1 only. Facilities without recipes use their building level as the tier.

Capacity is calculated from each station's concurrent craft capacity:

```
input  = eligible concurrent crafts x primary input quantity
output = eligible concurrent crafts x output quantity
```

`concurrent_crafts_per_player` is the per-station capacity used for the map.
The internal `refining_slots` buffer is not used. Only the primary refined item
is counted in `input`; tannin, wood logs, construction packs, binding ash and
other reagents are excluded. The full recipe is shown in the recipe tooltip,
and tapping the recipe name expands it on touch devices.

The capacity rows for different input tiers are independent maximums. The
station slots are shared between tiers, so rows must not be added together.
The detail panel shows the selected facility type's table; the facility
breakdown is shown below it. The facility type, input tier and region
selections are stored in `localStorage`.

Multi-city selection is available for one facility type at a time. Click
markers in multi-select mode or drag a rectangle to select claims. The
aggregate panel shows the summed eligible slots and the selected input tier's
full recipe inputs (reagents included) and outputs multiplied by those slots.
This aggregate material total is a different definition from the detail
panel's primary-input-only number, and different tiers still must not be
added together.

## Development

Requirements: [mise](https://mise.jdx.dev/) and Node 26 / pnpm 12.

```sh
mise install
mise run install
mise run dev
```

Build and test:

```sh
mise run typecheck
mise run test
mise run build
```

## Data updates

Claims and facilities are refreshed automatically every day at 04:00 JST by the
`Update data` workflow. It subscribes to the public relay mirror at
[relay.bitcraftsync.app](https://relay.bitcraftsync.app) over WebSocket for the
9 settlement regions (7, 8, 9, 12, 13, 14, 17, 18, 19), taking about two
minutes. If any region fails to fetch, the workflow exits with an error without
committing, so the existing snapshot stays in place.

The claim tier is the highest learned `Tier N Township` / `Tier N Homestead`
tech (`Starter Claim` alone is T2). Facility level and concurrent crafts come
from `building_desc.functions`.

When the data changed, the workflow commits `src/data/claims.json` and pushes
it; the push triggers the `Deploy` workflow. If the claims and stats are
unchanged, the script leaves the file (and its timestamp) as is, so there is no
commit. The push uses the `DATA_UPDATE_TOKEN` secret, a fine-grained PAT with
`Contents: Read and write` access to this repository. Without that secret the
workflow cannot push the update, and the deployed site stays unchanged.

Manual refresh (about two minutes):

```sh
mise run data
```

Commit the updated snapshot and push to deploy. The workflow can also be run
from the Actions tab (`Update data` > Run workflow).

`src/data/recipes.json` contains one representative recipe per facility type
and tier. It was generated from Brico's Toolbox data version `2026-11-18`.
The representative recipe is the main refined product for each type:

- Smelter: molten metal / nugget
- Kiln: brick
- Loom: cloth
- Tanning Tub: tanned pelt
- Oven: bread
- Cask: sauce

If the game changes recipes, regenerate this file from the same Brico data
categories. `scripts/enrich-recipes.ts` adds `primaryInputTotal` and
`primaryInputName` from the full recipe inputs; the capacity table uses the
primary input only. It fails when a primary input name is not matched. The UI
shows the selected recipe name and full recipe in the tooltip (tap to expand on
touch devices), so the assumption is visible.

## Capacity model notes

- Oven and Cask currently have only tier 1 recipes, so the input tier selector
  offers T1 only. Higher-tier stations still accept tier 1 recipes, which are
  included in the T1 row.
- Apiary, Peach Orchard and Animal Hutch have no recipe data. The capacity
  table is replaced by a note and the multi-city panel shows counts and slots.
- Cask uses the basic 1 -> 1 macerate recipe, not the large 5 -> 50 bulk recipe.
- Ancient world stations use the API function level, so they are T2. There is no
  special tier override.
- `recipes.json` keeps the full `inputs` for display and adds
  `primaryInputTotal` / `primaryInputName` for the capacity calculation.
- Map markers follow Brico's dark-theme `--bc-tier-color-1..10` and are colored
  by the claim's highest eligible facility tier. Panel text and chips follow the
  light-theme values. T9 text is lifted slightly for contrast on the dark panel.
- Claims without coordinates or without any of the six facility types are not
  written to the snapshot.
- The map is rendered from an external iframe SDK. If maps.trinit.is is
  unavailable, the data panels still load but the map cannot.

## Deployment

Enable GitHub Pages for the repository with "GitHub Actions" as the source.
Pushing to `main` builds and deploys to GitHub Pages via the `Deploy` workflow.
The Astro base path is `/BC_Buildings_Map`.

## License

Mozilla Public License 2.0. See [LICENSE](./LICENSE).

Game names and data belong to Clockwork Labs.
