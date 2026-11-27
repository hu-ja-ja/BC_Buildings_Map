import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extractFacilities, type Building } from '../src/lib/buildings';
import { type Claim } from '../src/lib/facilities';

const API_BASE = 'https://bitjita.com';
const USER_AGENT =
  'BC_Buildings_Map/0.1 (+https://github.com/hu-ja-ja/BC_Buildings_Map)';
const APP_IDENTIFIER = 'BC_Buildings_Map';
// about 230 requests/minute by default, under the 250/min limit
const REQUEST_INTERVAL_MS = Number(process.env.REQUEST_INTERVAL_MS ?? 260);
const WORKERS = 4;
const OUT_PATH = fileURLToPath(new URL('../src/data/claims.json', import.meta.url));

interface BitjitaClaim {
  entityId: string;
  name: string;
  regionId: number;
  regionName: string;
  tier: number;
  locationX: number | null;
  locationZ: number | null;
}

class RateLimiter {
  private last = 0;
  private queue: Promise<void> = Promise.resolve();

  // A promise chain keeps the interval even when workers call this together.
  wait(): Promise<void> {
    const slot = this.queue.then(async () => {
      const waitMs = Math.max(0, this.last + REQUEST_INTERVAL_MS - Date.now());
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      this.last = Date.now();
    });
    this.queue = slot;
    return slot;
  }
}

const limiter = new RateLimiter();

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

async function fetchJson<T>(path: string): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 4; attempt++) {
    await limiter.wait();
    try {
      const response = await fetch(`${API_BASE}${path}`, {
        headers: {
          'User-Agent': USER_AGENT,
          'x-app-identifier': APP_IDENTIFIER,
        },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 429) {
        const parsed = Number(response.headers.get('retry-after'));
        const retryAfter = Number.isFinite(parsed) ? parsed : 5;
        lastError = new Error(`${path} -> HTTP 429`);
        console.warn(`429 on ${path}; retrying in ${retryAfter}s`);
        await sleep(retryAfter * 1000);
        continue;
      }
      if (!response.ok) {
        throw new Error(`${path} -> HTTP ${response.status}`);
      }
      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      if (attempt === 4) break;
      await sleep(attempt * 1000);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function fetchClaims(): Promise<BitjitaClaim[]> {
  const claims: BitjitaClaim[] = [];
  let total = Number.POSITIVE_INFINITY;
  for (let page = 1; ; page++) {
    const data = await fetchJson<{
      claims: BitjitaClaim[];
      count: string | number;
    }>(`/api/claims?limit=100&page=${page}`);
    total = Number(data.count);
    if (!data.claims?.length) break;
    claims.push(...data.claims);
    if (claims.length >= total) break;
  }
  const unique = new Map(claims.map((claim) => [claim.entityId, claim]));
  if (Number.isFinite(total) && unique.size < total) {
    throw new Error(
      `BitJita reported ${total} claims but only ${unique.size} unique claims were fetched`,
    );
  }
  return [...unique.values()];
}

async function main(): Promise<void> {
  console.log('Fetching BitJita claims...');
  const claims = await fetchClaims();
  if (claims.length === 0) {
    throw new Error(
      'BitJita returned no claims; src/data/claims.json was not updated',
    );
  }
  console.log(`Claims: ${claims.length}`);

  const results: Claim[] = [];
  let cursor = 0;
  let processed = 0;
  let skippedNoLocation = 0;
  let skippedNoFacilities = 0;
  let failed = 0;
  let totalFacilities = 0;

  async function worker(): Promise<void> {
    while (true) {
      const index = cursor++;
      if (index >= claims.length) return;
      const claim = claims[index];
      if (claim.locationX == null || claim.locationZ == null) {
        skippedNoLocation += 1;
        processed += 1;
        continue;
      }
      try {
        const buildings = await fetchJson<Building[]>(
          `/api/claims/${claim.entityId}/buildings`,
        );
        const facilities = extractFacilities(buildings);
        if (Object.keys(facilities).length > 0) {
          const count = Object.values(facilities).reduce(
            (sum, tiers) =>
              sum + Object.values(tiers).reduce((s, data) => s + data.count, 0),
            0,
          );
          totalFacilities += count;
          results.push({
            id: claim.entityId,
            name: claim.name || 'Unnamed',
            regionId: claim.regionId,
            regionName: claim.regionName,
            tier: claim.tier,
            x: Math.round(claim.locationX / 3),
            y: Math.round((38398 - claim.locationZ) / 3),
            facilities,
          });
        } else {
          skippedNoFacilities += 1;
        }
      } catch (error) {
        failed += 1;
        console.warn(`Failed ${claim.entityId} (${claim.name}): ${String(error)}`);
      }
      processed += 1;
      if (processed % 50 === 0) {
        console.log(`  ${processed}/${claims.length} claims processed`);
      }
    }
  }

  await Promise.all(Array.from({ length: WORKERS }, () => worker()));

  // A partial snapshot would silently drop claims from the deployed map.
  if (failed > 0) {
    throw new Error(
      `${failed} claim(s) failed to fetch; src/data/claims.json was not updated`,
    );
  }

  results.sort(
    (a, b) =>
      a.regionId - b.regionId ||
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  );

  const stats = {
    totalClaims: claims.length,
    claimsWithFacilities: results.length,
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
      stableStringify(previous.claims) === stableStringify(results) &&
      stableStringify(previous.stats) === stableStringify(stats)
    ) {
      console.log('No claim changes; src/data/claims.json was left as is');
      return;
    }
  } catch {
    // First run or an unreadable snapshot; write a new one.
  }

  const output = {
    source: 'BitJita',
    api: API_BASE,
    generatedAt: new Date().toISOString(),
    stats,
    claims: results,
  };

  await mkdir(fileURLToPath(new URL('../src/data/', import.meta.url)), {
    recursive: true,
  });
  await writeFile(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(
    `Wrote ${results.length} claims / ${totalFacilities} facilities to src/data/claims.json`,
  );
  console.log(
    `Skipped: ${skippedNoLocation} without coordinates, ${skippedNoFacilities} without target facilities`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
