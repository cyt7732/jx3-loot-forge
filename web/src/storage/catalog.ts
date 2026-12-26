import type { CatalogItem, CatalogMap, CatalogSnapshot, CatalogSource } from '../domain/types';

const DATABASE_NAME = 'jx3-loot-forge';
const STORE_NAME = 'catalog';
const LEGACY_OVERRIDE_KEY = 'std';
const OVERRIDE_KEY_PREFIX = 'catalog_override_';
const OFFICIAL_KEY_PREFIX = 'official_catalog_';
const MAX_DATA_PACK_BYTES = 25 * 1024 * 1024;

type CatalogClient = 'std' | 'origin';

export type CompactCatalogSource = readonly [mapId: number, bossRef: number | string];
export type RawCatalogSource = CatalogSource | CompactCatalogSource;
export type RawCatalogItem = Omit<CatalogItem, 'sources'> & {
  sources: RawCatalogSource[];
};
export type RawCatalogSnapshot = Omit<CatalogSnapshot, 'items'> & {
  items: RawCatalogItem[];
};

export type CatalogSelection = {
  snapshot: CatalogSnapshot;
  usedOverride: boolean;
};

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isLegacyCatalogSource(value: unknown): value is CatalogSource {
  if (!isObjectRecord(value)) return false;
  return (
    Number.isSafeInteger(value.mapId)
    && typeof value.mapName === 'string'
    && typeof value.expansion === 'string'
    && typeof value.difficulty === 'string'
    && typeof value.bossName === 'string'
  );
}

function isCompactCatalogSource(value: unknown): value is CompactCatalogSource {
  return Array.isArray(value);
}

function snapshotHasCompactSources(items: readonly RawCatalogItem[]): boolean {
  for (const item of items) {
    if (!Array.isArray(item.sources)) continue;
    for (const source of item.sources) {
      if (isCompactCatalogSource(source)) return true;
    }
  }
  return false;
}

function hydrateSource(source: unknown, mapById: ReadonlyMap<number, CatalogMap>, itemName: string): CatalogSource {
  if (isCompactCatalogSource(source)) {
    if (source.length !== 2) throw new Error(`物品“${itemName}”包含无效的来源格式。`);
    const [mapId, bossRef] = source;
    if (!Number.isSafeInteger(mapId)) throw new Error(`物品“${itemName}”包含不存在的来源 MapID。`);
    const map = mapById.get(mapId);
    if (!map) throw new Error(`物品“${itemName}”包含不存在的来源 MapID。`);

    let bossName: string;
    if (typeof bossRef === 'number') {
      if (!Number.isSafeInteger(bossRef) || bossRef < 0 || bossRef >= map.bossNames.length) {
        throw new Error(`物品“${itemName}”包含无效的来源首领索引。`);
      }
      bossName = map.bossNames[bossRef];
    } else if (typeof bossRef === 'string' && bossRef.length > 0) {
      bossName = bossRef;
    } else {
      throw new Error(`物品“${itemName}”包含无效的来源首领名称。`);
    }

    return {
      mapId: map.mapId,
      mapName: map.name,
      expansion: map.expansion,
      difficulty: map.difficulty,
      bossName,
    };
  }

  if (isLegacyCatalogSource(source)) {
    return source;
  }

  throw new Error(`物品“${itemName}”包含无效的来源格式。`);
}

/**
 * 将紧凑格式（`[mapId, bossIndexOrName]`）或旧对象格式的数据包还原为完整 `CatalogSnapshot`。
 * 对已水合/旧格式数据包零拷贝原样返回，保持 100% 向后兼容。
 */
export function hydrateCatalogSnapshot(raw: unknown): CatalogSnapshot {
  if (!isObjectRecord(raw)) throw new Error('数据目录结构无效。');
  const snapshot = raw as Partial<RawCatalogSnapshot>;
  if (!Array.isArray(snapshot.maps) || !Array.isArray(snapshot.items)) {
    throw new Error('数据目录版本或结构不受支持。');
  }

  if (!snapshotHasCompactSources(snapshot.items)) {
    return snapshot as CatalogSnapshot;
  }

  const mapById = new Map<number, CatalogMap>();
  for (const map of snapshot.maps) {
    if (map && Number.isSafeInteger(map.mapId)) {
      mapById.set(map.mapId, map);
    }
  }

  const items: CatalogItem[] = snapshot.items.map((item) => {
    if (!item || !Array.isArray(item.sources)) throw new Error('数据目录包含无效物品。');
    if (!item.sources.some(isCompactCatalogSource)) {
      return item as CatalogItem;
    }
    const itemName = typeof item.name === 'string' ? item.name : String(item.id ?? '');
    return {
      ...item,
      sources: item.sources.map((source) => hydrateSource(source, mapById, itemName)),
    };
  });

  return {
    ...(snapshot as Omit<CatalogSnapshot, 'items'>),
    items,
  };
}

function allSourcesMatchMaps(
  snapshot: Pick<CatalogSnapshot, 'items'>,
  mapById: ReadonlyMap<number, CatalogMap>,
): boolean {
  for (const item of snapshot.items) {
    for (const source of item.sources) {
      const map = mapById.get(source.mapId);
      if (
        !map
        || source.mapName !== map.name
        || source.expansion !== map.expansion
        || source.difficulty !== map.difficulty
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * 将数据包中的 `items[*].sources` 压缩为紧凑元组 `[mapId, bossIndexOrName]`，
 * 以便 IndexedDB 缓存与持久化更省空间；无法无损映射的极端来源回退保留对象。
 */
export function compactCatalogSnapshot(snapshot: CatalogSnapshot | RawCatalogSnapshot): RawCatalogSnapshot {
  const mapById = new Map<number, CatalogMap>();
  const bossIndexByMapId = new Map<number, Map<string, number>>();
  for (const map of snapshot.maps) {
    mapById.set(map.mapId, map);
    bossIndexByMapId.set(map.mapId, new Map(map.bossNames.map((name, index) => [name, index])));
  }

  const items: RawCatalogItem[] = snapshot.items.map((item) => ({
    ...item,
    sources: item.sources.map((source): RawCatalogSource => {
      if (isCompactCatalogSource(source)) {
        const [mapId, bossRef] = source;
        if (typeof bossRef === 'string') {
          const bossIndex = bossIndexByMapId.get(mapId)?.get(bossRef);
          if (bossIndex !== undefined) return [mapId, bossIndex];
        }
        return source;
      }
      const map = mapById.get(source.mapId);
      if (
        !map
        || source.mapName !== map.name
        || source.expansion !== map.expansion
        || source.difficulty !== map.difficulty
      ) {
        return source;
      }
      const bossIndex = bossIndexByMapId.get(source.mapId)?.get(source.bossName);
      return bossIndex !== undefined ? [source.mapId, bossIndex] : [source.mapId, source.bossName];
    }),
  }));

  return {
    ...snapshot,
    items,
  };
}

async function computeSnapshotContentHash(snapshot: RawCatalogSnapshot | CatalogSnapshot): Promise<string> {
  const hashInput = JSON.stringify({ ...snapshot, catalogVersion: '', generatedAt: '', contentHash: '' });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hashInput));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function loadOfficialCatalogCache(client: CatalogClient): Promise<CatalogSnapshot | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const database = await openDatabase();
    try {
      const key = `${OFFICIAL_KEY_PREFIX}${client}`;
      const value = await runRequest(database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key));
      if (!isObjectRecord(value)) return null;
      const snapshot = value as Partial<RawCatalogSnapshot>;
      if (
        snapshot.schemaVersion === 1
        && snapshot.client === client
        && Array.isArray(snapshot.maps)
        && Array.isArray(snapshot.items)
      ) {
        return hydrateCatalogSnapshot(snapshot);
      }
      return null;
    } finally {
      database.close();
    }
  } catch {
    return null;
  }
}

export async function saveOfficialCatalogCache(client: CatalogClient, snapshot: CatalogSnapshot): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const database = await openDatabase();
    try {
      const key = `${OFFICIAL_KEY_PREFIX}${client}`;
      const storable = compactCatalogSnapshot(snapshot);
      await runRequest(database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(storable, key));
    } finally {
      database.close();
    }
  } catch {
    // 忽略缓存存储异常，不阻塞前台业务
  }
}

function parseGeneratedAt(value: string | undefined): number | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/**
 * Select the catalog that should be active at startup.
 *
 * An override is user data and is still allowed to win when it is demonstrably
 * newer than the packaged catalog.  An older, equally dated, or untrusted
 * override is not allowed to hide the catalog shipped with the current app.
 * The old value remains in IndexedDB so that the user can still export or
 * replace it deliberately.
 */
export function selectCatalogSnapshot(
  embedded: CatalogSnapshot,
  override: CatalogSnapshot | null,
): CatalogSelection {
  if (!override) return { snapshot: embedded, usedOverride: false };
  if (override.client !== embedded.client) return { snapshot: embedded, usedOverride: false };
  if (override.contentHash === embedded.contentHash) return { snapshot: override, usedOverride: true };

  const embeddedGeneratedAt = parseGeneratedAt(embedded.generatedAt);
  const overrideGeneratedAt = parseGeneratedAt(override.generatedAt);
  if (
    embeddedGeneratedAt !== null
    && overrideGeneratedAt !== null
    && overrideGeneratedAt > embeddedGeneratedAt
  ) {
    return { snapshot: override, usedOverride: true };
  }

  return { snapshot: embedded, usedOverride: false };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolvePromise, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolvePromise(request.result);
    request.onerror = () => reject(request.error ?? new Error('无法打开本地目录数据库。'));
  });
}

function runRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolvePromise, reject) => {
    request.onsuccess = () => resolvePromise(request.result);
    request.onerror = () => reject(request.error ?? new Error('本地目录数据库操作失败。'));
  });
}

export async function loadCatalogOverride(client: CatalogClient): Promise<CatalogSnapshot | null> {
  if (typeof indexedDB === 'undefined') return null;
  const database = await openDatabase();
  try {
    const store = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME);
    let value = await runRequest(store.get(`${OVERRIDE_KEY_PREFIX}${client}`));
    // 兼容 v1.6.3 及之前的单一槽位：旧键只可能存放旗舰端数据包
    if (!value && client === 'std') value = await runRequest(store.get(LEGACY_OVERRIDE_KEY));
    return value ? await validateCatalogSnapshot(value, client) : null;
  } finally {
    database.close();
  }
}

export async function saveCatalogOverride(client: CatalogClient, snapshot: CatalogSnapshot): Promise<void> {
  const { storable } = await validateCatalogSnapshotInternal(snapshot, client);
  const database = await openDatabase();
  try {
    const store = database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME);
    await runRequest(store.put(storable, `${OVERRIDE_KEY_PREFIX}${client}`));
    if (client === 'std') await runRequest(store.delete(LEGACY_OVERRIDE_KEY));
  } finally {
    database.close();
  }
}

export async function clearCatalogOverride(client: CatalogClient): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const database = await openDatabase();
  try {
    const store = database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME);
    await runRequest(store.delete(`${OVERRIDE_KEY_PREFIX}${client}`));
    if (client === 'std') await runRequest(store.delete(LEGACY_OVERRIDE_KEY));
  } finally {
    database.close();
  }
}

export async function parseCatalogDataPack(text: string, client: CatalogClient): Promise<CatalogSnapshot> {
  if (new TextEncoder().encode(text).byteLength > MAX_DATA_PACK_BYTES) throw new Error('数据包超过 25 MiB 限制。');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('数据包不是有效的 JSON 文件。');
  }
  const declared = (parsed as Partial<CatalogSnapshot> | null)?.client;
  if (declared === 'std' || declared === 'origin') {
    if (declared !== client) {
      throw new Error(`该数据包属于「${declared === 'std' ? '旗舰正式服' : '缘起怀旧服'}」，请先切换到对应客户端再导入。`);
    }
  }
  return validateCatalogSnapshot(parsed, client);
}

type ValidatedCatalogResult = {
  hydrated: CatalogSnapshot;
  storable: RawCatalogSnapshot | CatalogSnapshot;
};

async function validateCatalogSnapshotInternal(
  value: unknown,
  client: CatalogClient = 'std',
): Promise<ValidatedCatalogResult> {
  if (!isObjectRecord(value)) throw new Error('数据包结构无效。');
  const snapshot = value as RawCatalogSnapshot;
  if (snapshot.schemaVersion !== 1 || snapshot.client !== client || !Array.isArray(snapshot.maps) || !Array.isArray(snapshot.items)) {
    throw new Error('不支持的数据包版本。');
  }
  if (
    snapshot.completeness?.status !== 'complete'
    || snapshot.completeness.expectedMapCount !== snapshot.maps.length
    || snapshot.completeness.fetchedMapCount !== snapshot.maps.length
    || snapshot.completeness.failures.length !== 0
  ) {
    throw new Error('数据包没有通过完整性检查。');
  }
  if (snapshot.stats.maps !== snapshot.maps.length || snapshot.stats.uniqueItems !== snapshot.items.length) {
    throw new Error('数据包统计与内容不一致。');
  }
  if (!Number.isSafeInteger(snapshot.stats.bosses) || !Number.isSafeInteger(snapshot.stats.drops) || snapshot.stats.drops < snapshot.items.length) {
    throw new Error('数据包统计字段无效。');
  }
  if (!/^[a-f0-9]{64}$/u.test(snapshot.contentHash)) throw new Error('数据包内容哈希格式无效。');

  const ids = new Set<string>();
  const mapById = new Map<number, CatalogMap>();
  let bossCount = 0;
  for (const map of snapshot.maps) {
    if (
      !isObjectRecord(map)
      || !Number.isSafeInteger(map.mapId)
      || mapById.has(map.mapId)
      || !Array.isArray(map.bossNames)
      || map.bossNames.some((bossName) => typeof bossName !== 'string')
      || !Array.isArray(map.itemIds)
    ) {
      throw new Error('数据包包含无效或重复 MapID。');
    }
    mapById.set(map.mapId, map);
    bossCount += map.bossNames.length;
  }

  for (const item of snapshot.items) {
    if (!isObjectRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || ids.has(item.id) || !Array.isArray(item.sources)) {
      throw new Error('数据包包含无效或重复物品。');
    }
    ids.add(item.id);
  }
  if (bossCount !== snapshot.stats.bosses) throw new Error('数据包 Boss 统计与内容不一致。');

  for (const map of snapshot.maps) {
    if (map.itemIds.some((id) => !ids.has(id))) throw new Error(`MapID ${map.mapId} 引用了不存在的物品。`);
  }

  // 逐条校验来源（同时兼容紧凑元组 `[mapId, bossIndexOrName]` 与旧对象格式）
  for (const item of snapshot.items) {
    for (const source of item.sources) {
      if (isCompactCatalogSource(source)) {
        if (source.length !== 2) throw new Error(`物品“${item.name}”包含无效的来源格式。`);
        const [mapId, bossRef] = source;
        if (!Number.isSafeInteger(mapId) || !mapById.has(mapId)) {
          throw new Error(`物品“${item.name}”包含不存在的来源 MapID。`);
        }
        const map = mapById.get(mapId)!;
        if (typeof bossRef === 'number') {
          if (!Number.isSafeInteger(bossRef) || bossRef < 0 || bossRef >= map.bossNames.length) {
            throw new Error(`物品“${item.name}”包含无效的来源首领索引。`);
          }
        } else if (typeof bossRef !== 'string' || bossRef.length === 0) {
          throw new Error(`物品“${item.name}”包含无效的来源首领名称。`);
        }
      } else if (isLegacyCatalogSource(source)) {
        if (!mapById.has(source.mapId)) {
          throw new Error(`物品“${item.name}”包含不存在的来源 MapID。`);
        }
      } else {
        throw new Error(`物品“${item.name}”包含不存在的来源 MapID。`);
      }
    }
  }

  const hasCompact = snapshotHasCompactSources(snapshot.items);
  const directHash = await computeSnapshotContentHash(snapshot);

  if (directHash === snapshot.contentHash) {
    if (hasCompact) {
      const hydrated = hydrateCatalogSnapshot(snapshot);
      return { hydrated, storable: snapshot };
    }
    const hydrated = snapshot as CatalogSnapshot;
    const storable = allSourcesMatchMaps(hydrated, mapById) ? compactCatalogSnapshot(hydrated) : hydrated;
    return { hydrated, storable };
  }

  if (hasCompact) {
    // 兼容：旧对象格式数据包在写入 IndexedDB 时以紧凑形态存储，读取二次校验时还原比对原始哈希
    const hydrated = hydrateCatalogSnapshot(snapshot);
    const hydratedHash = await computeSnapshotContentHash(hydrated);
    if (hydratedHash === snapshot.contentHash) {
      return { hydrated, storable: snapshot };
    }
  } else {
    // 兼容：紧凑格式数据包在 parseCatalogDataPack 水合后交由 saveCatalogOverride 二次校验
    const hydrated = snapshot as CatalogSnapshot;
    if (allSourcesMatchMaps(hydrated, mapById)) {
      const compacted = compactCatalogSnapshot(hydrated);
      const compactedHash = await computeSnapshotContentHash(compacted);
      if (compactedHash === snapshot.contentHash) {
        return { hydrated, storable: compacted };
      }
    }
  }

  throw new Error('数据包内容哈希校验失败。');
}

export async function validateCatalogSnapshot(value: unknown, client: CatalogClient = 'std'): Promise<CatalogSnapshot> {
  const { hydrated } = await validateCatalogSnapshotInternal(value, client);
  return hydrated;
}
