import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  claimTierOf,
  facilityFunctionOf,
  facilityTypeOfName,
  type BuildingDescRow,
} from '../src/lib/buildings';
import {
  type Claim,
  type ClaimFacilities,
  type FacilityType,
} from '../src/lib/facilities';

// Public BitCraft relay mirror. Subscribing over the v1.json wire needs no
// token; full snapshots for the 9 settlement regions arrive in one message.
const RELAY_HOST = 'relay.bitcraftsync.app';
const RELAY_PORT = 3000;
// Regions with player settlements in BitCraft 1.0; the other 16 are empty.
const REGIONS = [7, 8, 9, 12, 13, 14, 17, 18, 19] as const;
const PARALLEL = 3;
const SNAPSHOT_TIMEOUT_MS = 120_000;
const OUT_PATH = fileURLToPath(new URL('../src/data/claims.json', import.meta.url));

interface ClaimStateRow {
  entity_id: number;
  name?: string;
}
interface ClaimLocalRow {
  entity_id: number;
  location?: unknown;
}
interface ClaimTechStateRow {
  entity_id: number;
  learned?: number[];
}
interface ClaimTechDescRow {
  id: number;
  name: string;
}
interface BuildingStateRow {
  claim_entity_id: number;
  building_description_id: number;
}
interface BuildingDescRowWithId extends BuildingDescRow {
  id: number;
}
interface WorldRegionNameRow {
  id: number;
  player_facing_name: string;
}
interface TableSnapshot {
  table_name: string;
  updates?: Array<{ inserts?: string[] }>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Compares snapshots without depending on object key order.
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

// One-shot v1.json subscribe: resolves with every table's rows as keyed objects.
function snapshotOnce(
  db: string,
  queries: string[],
): Promise<Record<string, unknown[]>> {
  return new Promise((resolve, reject) => {
    const url = `wss://${RELAY_HOST}:${RELAY_PORT}/v1/database/${db}/subscribe`;
    const ws = new WebSocket(url, ['v1.json.spacetimedb']);
    let settled = false;
    const timer = setTimeout(() => {
      finish(() => reject(new Error(`${db}: timed out after ${SNAPSHOT_TIMEOUT_MS}ms`)));
    }, SNAPSHOT_TIMEOUT_MS);
    function finish(fn: () => void): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // Socket already closed; the resolution below still counts.
      }
      fn();
    }
    ws.onopen = () => {
      ws.send(
        JSON.stringify({ Subscribe: { query_strings: queries, request_id: 1 } }),
      );
    };
    ws.onmessage = (event) => {
      const data = typeof event.data === 'string' ? event.data : '';
      if (!data || data.includes('IdentityToken')) return;
      let msg: unknown;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      const record = msg as Record<string, unknown>;
      const init = record.InitialSubscription as
        | { database_update?: { tables?: TableSnapshot[] } }
        | undefined;
      const tables = init?.database_update?.tables;
      if (tables) {
        const out: Record<string, unknown[]> = {};
        for (const table of tables) {
          out[table.table_name] = (table.updates ?? []).flatMap((update) =>
            (update.inserts ?? []).map((row) => JSON.parse(row) as unknown),
          );
        }
        finish(() => resolve(out));
        return;
      }
      const failed = (
        record.TransactionUpdate as
          | { status?: { Failed?: unknown } }
          | undefined
      )?.status?.Failed;
      if (failed !== undefined) {
        finish(() => reject(new Error(`${db}: ${String(failed).slice(0, 200)}`)));
      }
    };
    ws.onerror = () => finish(() => reject(new Error(`${db}: websocket error`)));
  });
}

async function snapshot(
  db: string,
  queries: string[],
): Promise<Record<string, unknown[]>> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await snapshotOnce(db, queries);
    } catch (error) {
      lastError = error;
      console.warn(
        `  ${db}: attempt ${attempt} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      if (attempt < 2) await sleep(5_000);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

interface RegionResult {
  claims: Claim[];
  totalClaims: number;
  totalFacilities: number;
  skippedNoLocation: number;
  skippedNoFacilities: number;
}

type FacilityEntry = { type: FacilityType; level: number; slots: number };

function locationOf(row: ClaimLocalRow): { x: number; z: number } | undefined {
  const loc = (
    row.location as [unknown, { x?: unknown; z?: unknown } | null] | undefined
  )?.[1];
  if (
    loc &&
    typeof loc.x === 'number' &&
    typeof loc.z === 'number' &&
    Number.isFinite(loc.x) &&
    Number.isFinite(loc.z)
  ) {
    return { x: loc.x, z: loc.z };
  }
  return undefined;
}

async function fetchRegion(
  regionId: number,
  regionName: string,
): Promise<RegionResult> {
  const tables = await snapshot(`idc-${regionId}`, [
    'SELECT * FROM claim_state',
    'SELECT * FROM claim_local_state',
    'SELECT * FROM claim_tech_state',
    'SELECT * FROM claim_tech_desc',
    'SELECT * FROM building_state',
    'SELECT * FROM building_desc',
  ]);

  // Guard: a renamed settlement tech would silently drop every claim to T1.
  const techDescs = tables.claim_tech_desc as ClaimTechDescRow[];
  const techNameById = new Map(techDescs.map((desc) => [desc.id, desc.name]));
  const settlementTechs = techDescs.filter((desc) =>
    /^Tier \d+ (Township|Homestead)$/.test(desc.name),
  ).length;
  if (settlementTechs !== 16) {
    throw new Error(
      `idc-${regionId}: expected 16 settlement techs (Township/Homestead x8), found ${settlementTechs}`,
    );
  }

  const facilityByDesc = new Map<number, FacilityEntry>();
  for (const desc of tables.building_desc as BuildingDescRowWithId[]) {
    const type = facilityTypeOfName(desc.name);
    if (!type) continue;
    const fn = facilityFunctionOf(desc);
    if (!fn) continue;
    facilityByDesc.set(desc.id, { type, level: fn.level, slots: fn.slots });
  }
  const facilitiesByClaim = new Map<number, FacilityEntry[]>();
  for (const building of tables.building_state as BuildingStateRow[]) {
    const info = facilityByDesc.get(building.building_description_id);
    if (!info) continue;
    const list = facilitiesByClaim.get(building.claim_entity_id) ?? [];
    list.push(info);
    facilitiesByClaim.set(building.claim_entity_id, list);
  }

  const localByClaim = new Map(
    (tables.claim_local_state as ClaimLocalRow[]).map((row) => [row.entity_id, row]),
  );
  const learnedByClaim = new Map<number, number[]>(
    (tables.claim_tech_state as ClaimTechStateRow[]).map((row) => [
      row.entity_id,
      row.learned ?? [],
    ]),
  );

  const claimStates = tables.claim_state as ClaimStateRow[];
  const claims: Claim[] = [];
  let skippedNoLocation = 0;
  let skippedNoFacilities = 0;
  let totalFacilities = 0;
  for (const claim of claimStates) {
    const facilityList = facilitiesByClaim.get(claim.entity_id);
    if (!facilityList) {
      skippedNoFacilities += 1;
      continue;
    }
    const local = localByClaim.get(claim.entity_id);
    const loc = local ? locationOf(local) : undefined;
    if (!loc) {
      skippedNoLocation += 1;
      continue;
    }
    const facilities: ClaimFacilities = {};
    for (const entry of facilityList) {
      const perType = (facilities[entry.type] ??= {});
      const perTier = (perType[String(entry.level)] ??= { count: 0, slots: 0 });
      perTier.count += 1;
      perTier.slots += entry.slots;
      totalFacilities += 1;
    }
    const { tier, kind } = claimTierOf(
      learnedByClaim.get(claim.entity_id) ?? [],
      (techId) => techNameById.get(techId),
    );
    claims.push({
      // v1.json delivers entity ids as JS numbers; the same rounding applies
      // to every join key, and the UI only matches ids against themselves.
      id: String(claim.entity_id),
      name: claim.name || 'Unnamed',
      regionId,
      regionName,
      tier,
      kind,
      x: Math.round(loc.x / 3),
      y: Math.round((38398 - loc.z) / 3),
      facilities,
    });
  }

  return {
    claims,
    totalClaims: claimStates.length,
    totalFacilities,
    skippedNoLocation,
    skippedNoFacilities,
  };
}

async function main(): Promise<void> {
  console.log('Fetching mirror region names...');
  const global = await snapshot('idc-global', [
    'SELECT * FROM world_region_name_state',
  ]);
  const regionNames = new Map(
    (global.world_region_name_state as WorldRegionNameRow[]).map((row) => [
      row.id,
      row.player_facing_name,
    ]),
  );

  const allClaims: Claim[] = [];
  let totalClaims = 0;
  let totalFacilities = 0;
  let skippedNoLocation = 0;
  let skippedNoFacilities = 0;

  for (let i = 0; i < REGIONS.length; i += PARALLEL) {
    const batch = REGIONS.slice(i, i + PARALLEL);
    const results = await Promise.all(
      batch.map(async (regionId) => {
        const regionName = regionNames.get(regionId);
        if (!regionName) {
          throw new Error(`idc-global has no name for region ${regionId}`);
        }
        console.log(`Region ${regionId} (${regionName})...`);
        const result = await fetchRegion(regionId, regionName);
        console.log(
          `  ${regionId}: ${result.claims.length}/${result.totalClaims} claims with facilities`,
        );
        return result;
      }),
    );
    for (const result of results) {
      allClaims.push(...result.claims);
      totalClaims += result.totalClaims;
      totalFacilities += result.totalFacilities;
      skippedNoLocation += result.skippedNoLocation;
      skippedNoFacilities += result.skippedNoFacilities;
    }
  }

  if (
    !allClaims.some(
      (claim) => claim.kind === 'Township' || claim.kind === 'Homestead',
    )
  ) {
    throw new Error(
      'No Township/Homestead claims found; the settlement tech mapping is broken',
    );
  }

  allClaims.sort(
    (a, b) =>
      a.regionId - b.regionId ||
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  );

  const stats = {
    totalClaims,
    claimsWithFacilities: allClaims.length,
    totalFacilities,
    skippedNoLocation,
    skippedNoFacilities,
  };

  try {
    const previous = JSON.parse(await readFile(OUT_PATH, 'utf8')) as {
      claims?: unknown;
      stats?: unknown;
    };
    if (
      stableStringify(previous.claims) === stableStringify(allClaims) &&
      stableStringify(previous.stats) === stableStringify(stats)
    ) {
      console.log('No claim changes; src/data/claims.json was left as is');
      return;
    }
  } catch {
    // First run or an unreadable snapshot; write a new one.
  }

  const output = {
    source: RELAY_HOST,
    api: `wss://${RELAY_HOST}:${RELAY_PORT}`,
    generatedAt: new Date().toISOString(),
    stats,
    claims: allClaims,
  };

  await mkdir(fileURLToPath(new URL('../src/data/', import.meta.url)), {
    recursive: true,
  });
  await writeFile(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(
    `Wrote ${allClaims.length} claims / ${totalFacilities} facilities to src/data/claims.json`,
  );
  console.log(
    `Skipped: ${skippedNoLocation} without coordinates, ${skippedNoFacilities} without target facilities`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
