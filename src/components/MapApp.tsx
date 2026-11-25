import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import { ExternalLink, Info, X } from 'lucide-solid';
import claimsJson from '../data/claims.json';
import recipesJson from '../data/recipes.json';
import {
  FACILITY_LABELS,
  FACILITY_TYPES,
  TIER_COLORS,
  type Claim,
  type ClaimsData,
  type FacilitySelection,
  type FacilityType,
  type Recipe,
  type RecipesData,
  facilityLabel,
  facilityTiers,
  facilityTotal,
  formatNumber,
  tierColor,
} from '../lib/facilities';
import {
  capacityRows,
  eligibleFacilities,
} from '../lib/capacity';

interface MapAppProps {
  base: string;
}

interface MarkerSummary {
  claim: Claim;
  count: number;
  slots: number;
  maxTier: number;
  input: number;
  output: number;
  hasRecipe: boolean;
}

const claimsData = claimsJson as unknown as ClaimsData;
const recipes = recipesJson as unknown as RecipesData;
const claims = claimsData.claims;
const REGION_IDS = new Set(claims.map((claim) => String(claim.regionId)));

const FILTER_STORAGE_KEY = 'bc-buildings-map:filters:v1';

interface SavedFilters {
  type: FacilitySelection;
  tier: number;
  region: string;
}

function loadSavedFilters(): SavedFilters {
  const fallback: SavedFilters = {
    type: 'all',
    tier: 1,
    region: 'all',
  };
  try {
    const raw = localStorage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SavedFilters>;
    const type =
      parsed.type === 'all' ||
      (typeof parsed.type === 'string' &&
        (FACILITY_TYPES as readonly string[]).includes(parsed.type))
        ? (parsed.type as FacilitySelection)
        : fallback.type;
    const tier =
      typeof parsed.tier === 'number' &&
      Number.isInteger(parsed.tier) &&
      parsed.tier >= 1 &&
      parsed.tier <= 10
        ? parsed.tier
        : fallback.tier;
    const region =
      typeof parsed.region === 'string' &&
      (parsed.region === 'all' || REGION_IDS.has(parsed.region))
        ? parsed.region
        : fallback.region;
    return { type, tier, region };
  } catch {
    return fallback;
  }
}

let sdkPromise: Promise<void> | null = null;

const SDK_SRC = 'https://maps.trinit.is/sdk.js';
const SDK_TIMEOUT_MS = 10_000;

function sdkTimeout(message: string): Promise<never> {
  return new Promise((_, reject) =>
    setTimeout(() => reject(new Error(message)), SDK_TIMEOUT_MS),
  );
}

function loadHexMapSdk(): Promise<void> {
  if (window.HexMap?.HexMap) return Promise.resolve();
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise((resolve, reject) => {
    const script = document.querySelector<HTMLScriptElement>(
      `script[src="${SDK_SRC}"]`,
    );
    if (!script) {
      reject(new Error('Hex Map SDK script tag is missing'));
      return;
    }

    const settle = (error?: Error) => {
      clearTimeout(timer);
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onLoad = () => {
      if (window.HexMap?.HexMap) settle();
      else settle(new Error('Hex Map SDK did not initialize'));
    };
    const onError = () => settle(new Error('Hex Map SDK failed to load'));
    // 静的タグが既に失敗していると load/error が来ないためタイムアウトで打ち切る
    const timer = setTimeout(
      () => settle(new Error('Hex Map SDK timed out')),
      SDK_TIMEOUT_MS,
    );

    script.addEventListener('load', onLoad);
    script.addEventListener('error', onError);
  });

  return sdkPromise;
}

function summarizeClaim(
  claim: Claim,
  type: FacilitySelection,
  tier: number,
): MarkerSummary {
  if (type === 'all') {
    let count = 0;
    let maxTier = 0;
    for (const facilityType of FACILITY_TYPES) {
      const eligible = eligibleFacilities(claim, facilityType, tier);
      count += eligible.count;
      if (eligible.maxTier > maxTier) maxTier = eligible.maxTier;
    }
    return {
      claim,
      count,
      slots: 0,
      maxTier,
      input: 0,
      output: 0,
      hasRecipe: false,
    };
  }

  const eligible = eligibleFacilities(claim, type, tier);
  const row = capacityRows(claim, type, recipes).find((item) => item.tier === tier);
  return {
    claim,
    count: eligible.count,
    slots: eligible.slots,
    maxTier: eligible.maxTier,
    input: row?.input ?? 0,
    output: row?.output ?? 0,
    hasRecipe: Boolean(row),
  };
}

function markerSize(count: number): number {
  if (count < 10) return 11;
  if (count < 100) return 13;
  return 15;
}

function truncate(value: string, max = 28): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function recipeDetail(recipe: Recipe): string {
  const inputs = recipe.inputs.map((item) => `${item.qty}x ${item.name}`).join(' + ');
  const outputs = recipe.outputs.map((item) => `${item.qty}x ${item.name}`).join(' + ');
  return `${recipe.name}\n${inputs} → ${outputs}`;
}

function formatDate(value: string): string {
  try {
    return new Intl.DateTimeFormat('ja-JP', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Tokyo',
    }).format(new Date(value));
  } catch {
    return value;
  }
}

export default function MapApp(props: MapAppProps) {
  let mapElement!: HTMLDivElement;
  let map: HexMapInstance | null = null;
  const markerClaims = new Map<string, Claim>();

  const savedFilters = loadSavedFilters();
  const [selectedType, setSelectedType] = createSignal<FacilitySelection>(
    savedFilters.type,
  );
  const [selectedRegion, setSelectedRegion] = createSignal(savedFilters.region);
  const [selectedTier, setSelectedTier] = createSignal(savedFilters.tier);
  const [selectedClaim, setSelectedClaim] = createSignal<Claim | null>(null);
  const [activeTab, setActiveTab] = createSignal<FacilityType>('Smelter');
  const [mapReady, setMapReady] = createSignal(false);
  const [mapError, setMapError] = createSignal<string | null>(null);

  const licensesHref = `${props.base.replace(/\/$/, '')}/licenses/`;

  const regions = createMemo(() => {
    const mapById = new Map<number, string>();
    for (const claim of claims) mapById.set(claim.regionId, claim.regionName);
    return [...mapById.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([id, name]) => ({ id: String(id), name }));
  });

  const tierOptions = Array.from({ length: 10 }, (_, index) => index + 1);

  const typeOptions: Array<{ value: FacilitySelection; label: string }> = [
    { value: 'all', label: 'すべての設備' },
    ...FACILITY_TYPES.map((type) => ({
      value: type,
      label: `${type} (${FACILITY_LABELS[type].ja})`,
    })),
  ];

  const visibleClaims = createMemo(() => {
    const type = selectedType();
    const tier = selectedTier();
    const region = selectedRegion();
    const result: MarkerSummary[] = [];
    for (const claim of claims) {
      if (region !== 'all' && String(claim.regionId) !== region) continue;
      const summary = summarizeClaim(claim, type, tier);
      if (summary.count > 0) result.push(summary);
    }
    return result;
  });

  const visibleFacilityCount = createMemo(() =>
    visibleClaims().reduce((sum, item) => sum + item.count, 0),
  );

  const facilityBreakdown = createMemo(() => {
    const claim = selectedClaim();
    if (!claim) return [];
    return FACILITY_TYPES.filter((type) => claim.facilities[type]).map((type) => ({
      type,
      tiers: facilityTiers(claim, type),
      total: facilityTotal(claim, type),
    }));
  });

  const activeCapacityRows = createMemo(() => {
    const claim = selectedClaim();
    if (!claim) return [];
    return capacityRows(claim, activeTab(), recipes);
  });

  function renderMarkers(): void {
    if (!map || !mapReady()) return;

    map.clearLayer('facilities');
    markerClaims.clear();

    const type = selectedType();
    const tier = selectedTier();
    for (const summary of visibleClaims()) {
      const label = facilityLabel(type);
      const capacityText =
        type !== 'all'
          ? summary.hasRecipe
            ? ` | T${tier} 投入${formatNumber(summary.input)} 精製${formatNumber(summary.output)}`
            : ` | T${tier} レシピなし`
          : '';
      const tooltip = `${truncate(summary.claim.name)} | ${label} ${summary.count}台 (最高T${summary.maxTier})${capacityText}`;
      const countText = summary.count > 999 ? '999+' : String(summary.count);

      map.addMarker({
        layer: 'facilities',
        id: summary.claim.id,
        x: summary.claim.x,
        y: summary.claim.y,
        shape: 'circle',
        text: countText,
        color: tierColor(summary.maxTier),
        size: markerSize(summary.count),
        tooltip,
      });
      markerClaims.set(summary.claim.id, summary.claim);
    }
  }

  function selectClaim(claim: Claim): void {
    setSelectedClaim(claim);
    const type = selectedType();
    const tab =
      type !== 'all' && claim.facilities[type]
        ? type
        : (FACILITY_TYPES.find((facilityType) => claim.facilities[facilityType]) ??
          'Smelter');
    setActiveTab(tab);
  }

  createEffect(() => {
    // Track filters so markers are redrawn when any of them changes.
    selectedType();
    selectedTier();
    selectedRegion();
    mapReady();
    renderMarkers();
  });

  createEffect(() => {
    const region = selectedRegion();
    const ready = mapReady();
    if (!map || !ready) return;
    if (region === 'all') {
      map.flyTo(6400, 6400, { zoom: 3 });
      return;
    }
    const regionClaims = claims.filter(
      (claim) => String(claim.regionId) === region,
    );
    if (regionClaims.length === 0) return;
    const centerX =
      regionClaims.reduce((sum, claim) => sum + claim.x, 0) / regionClaims.length;
    const centerY =
      regionClaims.reduce((sum, claim) => sum + claim.y, 0) / regionClaims.length;
    map.flyTo(centerX, centerY, { zoom: 4 });
  });

  createEffect(() => {
    const claim = selectedClaim();
    if (!claim) return;
    if (!visibleClaims().some((item) => item.claim.id === claim.id)) {
      setSelectedClaim(null);
    }
  });

  createEffect(() => {
    const type = selectedType();
    if (type !== 'all') setActiveTab(type);
  });

  createEffect(() => {
    const filters = {
      type: selectedType(),
      tier: selectedTier(),
      region: selectedRegion(),
    };
    try {
      localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(filters));
    } catch {
      // localStorage can be unavailable in private or restricted contexts.
    }
  });

  onMount(() => {
    let disposed = false;

    void (async () => {
      try {
        await loadHexMapSdk();
        if (disposed || !mapElement || !window.HexMap?.HexMap) return;
        const instance = window.HexMap.HexMap.create(mapElement, {
          server: 'https://maps.trinit.is',
          center: [6400, 6400],
          zoom: 3,
          interactive: true,
          showMinimap: false,
          showControls: false,
          showLayerPanel: false,
          theme: 'dark',
          builtinPacks: 'none',
        });
        map = instance;
        await Promise.race([
          instance.whenReady(),
          sdkTimeout('Hex Map embed did not become ready'),
        ]);
        if (disposed) {
          instance.destroy();
          map = null;
          return;
        }
        instance.on('markerclick', (payload) => {
          const event = payload as { markerId?: string };
          if (!event.markerId) return;
          const claim = markerClaims.get(event.markerId);
          if (claim) selectClaim(claim);
        });
        instance.createLayer('facilities', { label: '放置設備', minZoom: 2 });
        setMapReady(true);
      } catch (error) {
        if (!disposed) {
          setMapError(error instanceof Error ? error.message : String(error));
        }
      }
    })();

    onCleanup(() => {
      disposed = true;
      map?.destroy();
      map = null;
    });
  });

  return (
    <div class="map-shell">
      <div class="map-canvas" ref={mapElement} />

      <Show when={!mapReady() && !mapError()}>
        <div class="map-loading">
          <div class="spinner" />
          <p>地図を読み込み中...</p>
        </div>
      </Show>

      <Show when={mapError()}>
        <div class="map-error">
          <strong>地図を読み込めませんでした</strong>
          <p>{mapError()}</p>
          <p class="muted">maps.trinit.is への接続を確認してください。</p>
        </div>
      </Show>

      <aside
        class="control-panel panel"
        classList={{ 'has-detail': Boolean(selectedClaim()) }}
      >
        <div class="panel-heading">
          <h1>放置設備マップ</h1>
          <p class="subtitle">クレームごとの設備数と精製キャパシティ</p>
        </div>

        <div class="field">
          <label for="facility-type">設備タイプ</label>
          <select
            id="facility-type"
            value={selectedType()}
            onChange={(event) =>
              setSelectedType(event.currentTarget.value as FacilitySelection)
            }
          >
            <For each={typeOptions}>
              {(option) => <option value={option.value}>{option.label}</option>}
            </For>
          </select>
        </div>

        <div class="field-grid">
          <div class="field">
            <label for="item-tier">原料Tier</label>
            <select
              id="item-tier"
              value={String(selectedTier())}
              onChange={(event) => setSelectedTier(Number(event.currentTarget.value))}
            >
              <For each={tierOptions}>
                {(tier) => <option value={String(tier)}>T{tier} 以上</option>}
              </For>
            </select>
          </div>
          <div class="field">
            <label for="region">リージョン</label>
            <select
              id="region"
              value={selectedRegion()}
              onChange={(event) => setSelectedRegion(event.currentTarget.value)}
            >
              <option value="all">全リージョン</option>
              <For each={regions()}>
                {(region) => <option value={region.id}>{region.name}</option>}
              </For>
            </select>
          </div>
        </div>

        <div class="legend">
          <div class="legend-title">マーカー色 = 対象設備の最高ティア</div>
          <div class="legend-items">
            <For each={TIER_COLORS}>
              {(color, index) => (
                <span class="legend-item">
                  <span
                    class="swatch"
                    style={{ background: `#${color.toString(16).padStart(6, '0')}` }}
                  />
                  T{index() + 1}
                </span>
              )}
            </For>
          </div>
        </div>

        <div class="summary">
          <div>
            <strong>{visibleClaims().length}</strong> クレーム
          </div>
          <div>
            <strong>{formatNumber(visibleFacilityCount())}</strong> 台
          </div>
          <div class="muted">T{selectedTier()} 以上の設備</div>
        </div>

        <p class="note">
          0台のクレームは表示していません。
        </p>

        <div class="attribution">
          <div>
            Data: <a href="https://bitjita.com" target="_blank" rel="noreferrer">BitJita</a>
            {' / '}
            Recipes: <a href="https://brico.app" target="_blank" rel="noreferrer">brico.app</a>
            {' / '}
            Map: <a href="https://maps.trinit.is" target="_blank" rel="noreferrer">Hex Map</a>
          </div>
          <div>
            データ取得: {formatDate(claimsData.generatedAt)} / レシピ: {recipes.dataVersion}
          </div>
          <div>
            <a href={licensesHref}>ライセンス</a>
            {' / '}
            Clockwork Labsとは提携していません。
          </div>
        </div>
      </aside>

      <Show when={selectedClaim()} keyed>
        {(claim) => (
          <aside class="detail-panel panel">
              <div class="detail-header">
                <div>
                  <div class="eyebrow">
                    {claim.regionName} / Claim T{claim.tier}
                  </div>
                  <h2>{claim.name}</h2>
                </div>
                <button
                  type="button"
                  class="icon-button"
                  aria-label="閉じる"
                  onClick={() => setSelectedClaim(null)}
                >
                  <X size={18} />
                </button>
              </div>

              <div class="tabs" role="group" aria-label="設備タイプ">
                <For each={FACILITY_TYPES}>
                  {(type) => (
                    <button
                      type="button"
                      aria-pressed={activeTab() === type}
                      class="tab"
                      classList={{ active: activeTab() === type }}
                      title={FACILITY_LABELS[type].ja}
                      onClick={() => setActiveTab(type)}
                    >
                      {type}
                    </button>
                  )}
                </For>
              </div>

              <div class="capacity-section">
                <div class="capacity-heading">
                  <h3>
                    {activeTab()}{' '}
                    <span class="muted">{FACILITY_LABELS[activeTab()].ja}</span>
                  </h3>
                  <span class="muted">対象 = 原料Tier以上</span>
                </div>

                <Show
                  when={activeCapacityRows().length > 0}
                  fallback={<p class="muted">このタイプの容量データはありません。</p>}
                >
                  <table class="capacity-table">
                    <thead>
                      <tr>
                        <th>原料のティア</th>
                        <th>対象</th>
                        <th>枠</th>
                        <th>投入前</th>
                        <th>精製後</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={activeCapacityRows()}>
                        {(row) => (
                          <tr classList={{ selected: row.tier === selectedTier() }}>
                            <td class="tier-cell">
                              <strong>T{row.tier}</strong>
                              <span class="recipe-name" title={recipeDetail(row.recipe)}>
                                {row.recipe.name}
                              </span>
                            </td>
                            <td>{row.count}台</td>
                            <td>{formatNumber(row.slots)}</td>
                            <td>{formatNumber(row.input)}</td>
                            <td>{formatNumber(row.output)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </Show>

                <p class="note">
                  枠は対象設備の同時クラフト枠の合計です。投入前・精製後は1回分のレシピ数量×枠で、投入前は主原料のみ（タンニン・木材・建設資材などの補助資材は含みません）。同じ枠をTier間で共有するため、各行は独立した最大値で、行同士は合計できません。
                </p>
              </div>

              <div class="facility-breakdown">
                <h3>設備内訳</h3>
                <For each={facilityBreakdown()}>
                  {(entry) => (
                    <div class="facility-row">
                      <div class="facility-type">
                        <span>{entry.type}</span>
                        <span class="muted">
                          {FACILITY_LABELS[entry.type].ja} / {entry.total}台
                        </span>
                      </div>
                      <div class="facility-tiers">
                        <For each={entry.tiers}>
                          {(tier) => (
                            <span class="tier-chip">
                              T{tier[0]} ×{tier[1].count}
                              <span class="muted">
                                {' '}
                                / {formatNumber(tier[1].slots)}枠
                              </span>
                            </span>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </div>

              <div class="detail-footer">
                <Info size={13} />
                <span>
                  対象設備は「原料Tier以上」の設備です。投入前は主原料のみ、
                  精製後は産出数で計算しています。
                </span>
              </div>
            </aside>
          )}
      </Show>

      <a
        class="external-credit"
        href="https://github.com/hu-ja-ja/BC_Buildings_Map"
        target="_blank"
        rel="noreferrer"
      >
        <ExternalLink size={12} />
        hu-ja-ja/BC_Buildings_Map
      </a>
    </div>
  );
}
