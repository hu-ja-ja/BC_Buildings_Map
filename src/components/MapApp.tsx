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
import DropdownSelect, { type DropdownOption } from './DropdownSelect';
import claimsJson from '../data/claims.json';
import recipesJson from '../data/recipes.json';
import {
  FACILITY_LABELS,
  FACILITY_TYPES,
  type Claim,
  type ClaimsData,
  type FacilitySelection,
  type FacilityType,
  type Recipe,
  type RecipesData,
  claimTierLabel,
  facilityLabel,
  facilityTiers,
  facilityTotal,
  formatNumber,
  mapTierColor,
  selectableFacilityTiers,
  tierColorCss,
  tierContrastColorCss,
} from '../lib/facilities';
import {
  aggregateCapacity,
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

interface DragBox {
  left: number;
  top: number;
  width: number;
  height: number;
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

function recipeMaterials(recipe: Recipe): string {
  const inputs = recipe.inputs.map((item) => `${item.qty}x ${item.name}`).join(' + ');
  const outputs = recipe.outputs.map((item) => `${item.qty}x ${item.name}`).join(' + ');
  return `${inputs} → ${outputs}`;
}

function recipeDetail(recipe: Recipe): string {
  return `${recipe.name}\n${recipeMaterials(recipe)}`;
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

function tierHighlight(tier: number): Record<string, string> {
  return {
    background: tierColorCss(tier),
    color: tierContrastColorCss(tier),
  };
}

function hasRecipes(type: FacilitySelection): boolean {
  return type !== 'all' && Object.keys(recipes.types[type] ?? {}).length > 0;
}

export default function MapApp(props: MapAppProps) {
  let mapElement!: HTMLDivElement;
  let overlayElement!: HTMLDivElement;
  let detailPanel!: HTMLElement;
  let aggregatePanel!: HTMLElement;
  let dragOrigin: { x: number; y: number } | null = null;
  let dragPointerId: number | null = null;
  let dragView: Promise<HexMapView> | null = null;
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
  const [multiSelect, setMultiSelect] = createSignal(false);
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set());
  const [rangeSelecting, setRangeSelecting] = createSignal(false);
  const [dragBox, setDragBox] = createSignal<DragBox | null>(null);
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

  const tierOptions = createMemo<DropdownOption[]>(() => {
    const type = selectedType();
    const tiers =
      type === 'all'
        ? Array.from({ length: 10 }, (_, index) => index + 1)
        : selectableFacilityTiers(type, claims, recipes);
    return tiers.map((tier) => ({
      value: String(tier),
      label: `T${tier} 以上`,
      swatch: tierColorCss(tier),
    }));
  });

  const typeOptions: DropdownOption[] = [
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

  const selectedClaimRows = createMemo(() => {
    const type = selectedType();
    if (type === 'all') return [];
    const ids = selectedIds();
    if (ids.size === 0) return [];
    const tier = selectedTier();
    const visible = new Set(visibleClaims().map((item) => item.claim.id));
    return claims
      .filter((claim) => ids.has(claim.id) && visible.has(claim.id))
      .map((claim) => ({ claim, eligible: eligibleFacilities(claim, type, tier) }));
  });

  const aggregate = createMemo(() => {
    const type = selectedType();
    if (type === 'all') return null;
    const rows = selectedClaimRows();
    if (rows.length === 0) return null;
    return aggregateCapacity(
      rows.map((row) => row.claim),
      type,
      selectedTier(),
      recipes,
    );
  });

  const multiPanelVisible = createMemo(
    () => multiSelect() && selectedClaimRows().length > 0,
  );

  const selectedFacilityCount = createMemo(() =>
    selectedClaimRows().reduce((sum, row) => sum + row.eligible.count, 0),
  );

  const selectedSlotCount = createMemo(() =>
    selectedClaimRows().reduce((sum, row) => sum + row.eligible.slots, 0),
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
    const selected = multiSelect() ? selectedIds() : null;
    const label = facilityLabel(type);
    for (const summary of visibleClaims()) {
      const capacityText =
        type !== 'all' && hasRecipes(type)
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
        color: mapTierColor(summary.maxTier),
        size: markerSize(summary.count),
        glow: selected ? selected.has(summary.claim.id) : true,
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

  function clearSelection(): void {
    setSelectedIds(new Set<string>());
  }

  function exitMultiSelect(): void {
    setMultiSelect(false);
    cancelRangeSelection();
    clearSelection();
  }

  function toggleMultiSelect(): void {
    if (selectedType() === 'all') return;
    if (multiSelect()) {
      exitMultiSelect();
      return;
    }
    setSelectedClaim(null);
    setMultiSelect(true);
  }

  function toggleClaimSelection(id: string): void {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function cancelRangeSelection(): void {
    dragOrigin = null;
    dragPointerId = null;
    dragView = null;
    setDragBox(null);
    setRangeSelecting(false);
  }

  function toggleRangeSelection(): void {
    if (rangeSelecting()) {
      cancelRangeSelection();
      return;
    }
    setRangeSelecting(true);
  }

  function beginRangeDrag(event: PointerEvent): void {
    if (!rangeSelecting() || event.button !== 0 || !map) return;
    if (dragPointerId !== null) return;
    const rect = overlayElement.getBoundingClientRect();
    dragOrigin = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    dragPointerId = event.pointerId;
    dragView = map.getView();
    setDragBox({ left: dragOrigin.x, top: dragOrigin.y, width: 0, height: 0 });
    overlayElement.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function moveRangeDrag(event: PointerEvent): void {
    if (!dragOrigin) return;
    const rect = overlayElement.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    setDragBox({
      left: Math.min(dragOrigin.x, x),
      top: Math.min(dragOrigin.y, y),
      width: Math.abs(x - dragOrigin.x),
      height: Math.abs(y - dragOrigin.y),
    });
  }

  async function endRangeDrag(event: PointerEvent): Promise<void> {
    if (dragPointerId !== null && event.pointerId !== dragPointerId) return;
    if (!dragOrigin || !map) {
      cancelRangeSelection();
      return;
    }
    const rect = overlayElement.getBoundingClientRect();
    const box = dragBox();
    const viewPromise = dragView ?? map.getView();
    dragOrigin = null;
    dragPointerId = null;
    dragView = null;
    setRangeSelecting(false);
    setDragBox(null);
    if (!box || box.width < 4 || box.height < 4) return;
    if (rect.width <= 0 || rect.height <= 0) return;

    try {
      const view = await viewPromise;
      const spanX = view.bounds.x2 - view.bounds.x1;
      const spanY = view.bounds.y2 - view.bounds.y1;
      if (
        !Number.isFinite(spanX) ||
        !Number.isFinite(spanY) ||
        spanX <= 0 ||
        spanY <= 0
      ) {
        return;
      }
      const x1 = view.bounds.x1 + (box.left / rect.width) * spanX;
      const y1 = view.bounds.y1 + (box.top / rect.height) * spanY;
      const x2 = x1 + (box.width / rect.width) * spanX;
      const y2 = y1 + (box.height / rect.height) * spanY;
      if (![x1, y1, x2, y2].every(Number.isFinite)) return;
      const ids = new Set(
        visibleClaims()
          .filter(
            ({ claim }) =>
              claim.x >= x1 && claim.x <= x2 && claim.y >= y1 && claim.y <= y2,
          )
          .map(({ claim }) => claim.id),
      );
      setSelectedIds(ids);
    } catch {
      // The map may be destroyed while the view request is in flight.
    }
  }

  createEffect(() => {
    // Track filters so markers are redrawn when any of them changes.
    selectedType();
    selectedTier();
    selectedRegion();
    multiSelect();
    selectedIds();
    mapReady();
    renderMarkers();
  });

  createEffect(() => {
    if (selectedType() === 'all' && multiSelect()) exitMultiSelect();
  });

  createEffect(() => {
    if (!multiSelect()) return;
    const visible = new Set(visibleClaims().map((item) => item.claim.id));
    const current = selectedIds();
    const next = new Set([...current].filter((id) => visible.has(id)));
    if (next.size !== current.size) setSelectedIds(next);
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
    const options = tierOptions();
    const last = options[options.length - 1];
    if (!last || options.some((option) => Number(option.value) === selectedTier())) {
      return;
    }
    setSelectedTier(Number(last.value));
  });

  createEffect(() => {
    if (!selectedClaim()) return;
    queueMicrotask(() => detailPanel?.focus({ preventScroll: true }));
  });

  createEffect(() => {
    if (!multiPanelVisible()) return;
    queueMicrotask(() => aggregatePanel?.focus({ preventScroll: true }));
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
          if (multiSelect()) {
            toggleClaimSelection(event.markerId);
            return;
          }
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

      <Show when={rangeSelecting()}>
        <div
          class="selection-overlay"
          ref={overlayElement}
          onPointerDown={beginRangeDrag}
          onPointerMove={moveRangeDrag}
          onPointerUp={(event) => void endRangeDrag(event)}
          onPointerCancel={cancelRangeSelection}
        >
          <Show when={dragBox()} keyed>
            {(box) => (
              <div
                class="selection-rect"
                style={{
                  left: `${box.left}px`,
                  top: `${box.top}px`,
                  width: `${box.width}px`,
                  height: `${box.height}px`,
                }}
              />
            )}
          </Show>
        </div>
      </Show>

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
        classList={{
          'has-detail': Boolean(selectedClaim()),
          'has-aggregate': multiPanelVisible(),
        }}
      >
        <div class="panel-heading">
          <h1>放置設備マップ</h1>
          <p class="subtitle">クレームごとの設備数と精製キャパシティ</p>
        </div>

        <div class="field">
          <label for="facility-type">設備タイプ</label>
          <DropdownSelect
            id="facility-type"
            value={selectedType()}
            options={typeOptions}
            onChange={(value) => setSelectedType(value as FacilitySelection)}
          />
        </div>

        <div class="field-grid">
          <div class="field">
            <label for="item-tier">原料Tier</label>
            <DropdownSelect
              id="item-tier"
              value={String(selectedTier())}
              options={tierOptions()}
              onChange={(value) => setSelectedTier(Number(value))}
              triggerStyle={{
                'background-color': tierColorCss(selectedTier()),
                color: tierContrastColorCss(selectedTier()),
                'border-color': `${tierContrastColorCss(selectedTier())}66`,
                'font-weight': 650,
              }}
            />
          </div>
          <div class="field">
            <label for="region">リージョン</label>
            <DropdownSelect
              id="region"
              value={selectedRegion()}
              options={[
                { value: 'all', label: '全リージョン' },
                ...regions().map((region) => ({
                  value: region.id,
                  label: `R${region.id} ${region.name}`,
                })),
              ]}
              onChange={(value) => setSelectedRegion(value)}
            />
          </div>
        </div>

        <div class="selection-controls">
          <button
            type="button"
            class="tab"
            classList={{ active: multiSelect() }}
            aria-pressed={multiSelect()}
            disabled={selectedType() === 'all'}
            title={
              selectedType() === 'all'
                ? '設備タイプを選ぶと複数都市の合計を使えます'
                : 'マーカーをクリックして複数都市を選択します'
            }
            onClick={toggleMultiSelect}
          >
            {multiSelect() ? '複数選択を終了' : '複数都市を選択'}
          </button>
          <Show when={multiSelect()}>
            <button
              type="button"
              class="tab"
              classList={{ active: rangeSelecting() }}
              aria-pressed={rangeSelecting()}
              onClick={toggleRangeSelection}
            >
              {rangeSelecting() ? '範囲選択を中止' : '範囲選択'}
            </button>
            <button
              type="button"
              class="tab"
              disabled={selectedIds().size === 0}
              onClick={clearSelection}
            >
              クリア
            </button>
          </Show>
        </div>

        <Show when={multiSelect()}>
          <p class="note selection-note">
            {rangeSelecting()
              ? '地図上をドラッグして囲んだ都市を選択します。'
              : selectedIds().size > 0
                ? `${selectedIds().size}都市を選択中。マーカーをクリックすると追加・解除します。`
                : 'マーカーをクリックすると都市を選択できます。'}
          </p>
        </Show>

        <div class="summary">
          <div>
            <strong>{visibleClaims().length}</strong> クレーム
          </div>
          <div>
            <strong>{formatNumber(visibleFacilityCount())}</strong> 台
          </div>
          <div class="muted">
            <span
              class="tier-pill"
              style={tierHighlight(selectedTier())}
            >
              T{selectedTier()}
            </span>{' '}
            以上の設備
          </div>
        </div>

        <p class="note">
          0台のクレームは表示していません。
        </p>

        <div class="attribution">
          <div>
            Data: <a href="https://relay.bitcraftsync.app" target="_blank" rel="noreferrer">BitCraft Relay</a>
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
          <aside
            class="detail-panel panel"
            ref={detailPanel}
            tabindex="-1"
            aria-label="クレーム詳細"
          >
              <div class="detail-header">
                <div>
                  <div class="eyebrow">
                    {claim.regionName} /{' '}
                    <span
                      class="tier-pill"
                      style={tierHighlight(claim.tier)}
                    >
                      {claimTierLabel(claim)}
                    </span>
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
                  fallback={
                    <p class="muted">
                      {hasRecipes(activeTab())
                        ? 'このタイプの容量データはありません。'
                        : '精製レシピがないため、台数と枠のみ表示します。'}
                    </p>
                  }
                >
                  <table class="capacity-table">
                    <thead>
                      <tr>
                        <th>原料のティア</th>
                        <th>対象</th>
                        <th>枠</th>
                        <th class="key-col">投入前</th>
                        <th class="key-col">精製後</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={activeCapacityRows()}>
                        {(row) => (
                          <tr classList={{ selected: row.tier === selectedTier() }}>
                            <td class="tier-cell">
                              <span
                                class="tier-pill"
                                style={tierHighlight(row.tier)}
                              >
                                T{row.tier}
                              </span>
                              <details class="recipe-details">
                                <summary
                                  class="recipe-name"
                                  title={recipeDetail(row.recipe)}
                                >
                                  {row.recipe.name}
                                </summary>
                                <span class="recipe-materials">
                                  {recipeMaterials(row.recipe)}
                                </span>
                              </details>
                            </td>
                            <td>{row.count}台</td>
                            <td>{formatNumber(row.slots)}</td>
                            <td class="key-col">{formatNumber(row.input)}</td>
                            <td class="key-col">{formatNumber(row.output)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </Show>

                <Show when={activeCapacityRows().length > 0}>
                  <p class="note">
                    枠は対象設備の同時クラフト枠の合計です。投入前・精製後は1回分のレシピ数量×枠で、投入前は主原料のみ（タンニン・木材・建設資材などの補助資材は含みません）。同じ枠をTier間で共有するため、各行は独立した最大値で、行同士は合計できません。
                  </p>
                </Show>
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
                              <span
                                class="tier-pill"
                                style={tierHighlight(tier[0])}
                              >
                                T{tier[0]}
                              </span>{' '}
                              ×{tier[1].count}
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

      <Show when={multiPanelVisible()}>
        <aside
          class="detail-panel panel aggregate-panel"
          ref={aggregatePanel}
          tabindex="-1"
          aria-label="複数都市の合計"
        >
          <div class="detail-header">
            <div>
              <div class="eyebrow">{selectedType()}</div>
              <h2>複数都市の合計</h2>
              <span class="tier-badge" style={tierHighlight(selectedTier())}>
                原料T{selectedTier()}以上
              </span>
            </div>
            <button
              type="button"
              class="icon-button"
              aria-label="複数選択を終了"
              onClick={exitMultiSelect}
            >
              <X size={18} />
            </button>
          </div>

          <div class="summary">
            <div>
              <strong>{selectedClaimRows().length}</strong> 都市
            </div>
            <div>
              <strong>{formatNumber(selectedFacilityCount())}</strong> 台
            </div>
            <div>
              <strong>{formatNumber(selectedSlotCount())}</strong> 枠
            </div>
          </div>

          <Show
            when={aggregate()}
            keyed
            fallback={
              <Show
                when={hasRecipes(selectedType())}
                fallback={
                  <p class="note">
                    精製レシピがないため、台数と枠のみ表示します。
                  </p>
                }
              >
                <p class="note">
                  <span
                    class="tier-pill"
                    style={tierHighlight(selectedTier())}
                  >
                    T{selectedTier()}
                  </span>
                  のレシピがないため合計を表示できません。
                </p>
              </Show>
            }
          >
            {(total) => (
              <>
                <div class="material-section">
                  <h3>投入素材</h3>
                  <table class="capacity-table material-table">
                    <thead>
                      <tr>
                        <th>素材</th>
                        <th>数量</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={total.inputs}>
                        {(item) => (
                          <tr>
                            <td>{item.name}</td>
                            <td>{formatNumber(item.qty)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>

                <div class="material-section">
                  <h3>産出素材</h3>
                  <table class="capacity-table material-table">
                    <thead>
                      <tr>
                        <th>素材</th>
                        <th>数量</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={total.outputs}>
                        {(item) => (
                          <tr>
                            <td>{item.name}</td>
                            <td>{formatNumber(item.qty)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Show>

          <div class="selected-claims">
            <h3>選択中の都市</h3>
            <For each={selectedClaimRows()}>
              {(row) => (
                <div class="facility-row">
                  <div class="facility-type">
                    <span class="claim-name">
                      {row.claim.name}{' '}
                      <span
                        class="claim-tier"
                        style={tierHighlight(row.claim.tier)}
                      >
                        {claimTierLabel(row.claim)}
                      </span>
                    </span>
                    <span class="muted">
                      {row.claim.regionName} / {row.eligible.count}台
                    </span>
                  </div>
                  <div class="claim-actions">
                    <span class="tier-chip">
                      {formatNumber(row.eligible.slots)}枠
                    </span>
                    <button
                      type="button"
                      class="icon-button remove-claim"
                      aria-label={`${row.claim.name}の選択を解除`}
                      title="選択を解除"
                      onClick={() => toggleClaimSelection(row.claim.id)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              )}
            </For>
          </div>

          <Show when={aggregate()}>
            <p class="note">
              投入素材は補助資材を含むレシピ全素材×合計枠、産出素材も同様に1回分の産出数×合計枠です。同じ枠をTier間で共有するため、Tierを変えた合計とは足せません。
            </p>
          </Show>
        </aside>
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
