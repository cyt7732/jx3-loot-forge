import type { CatalogItem, CatalogSnapshot } from '../domain/types';
import {
  compactCatalogSnapshot,
  hydrateCatalogSnapshot,
  loadOfficialCatalogCache,
  saveOfficialCatalogCache,
} from '../storage/catalog';

export * from './levels';
export { compactCatalogSnapshot, hydrateCatalogSnapshot };

/**
 * A deliberately tiny placeholder keeps the application shell renderable
 * while the full catalog is fetched after hydration. The actual embedded
 * catalog is loaded by loadCatalogSnapshot().
 */
export const catalogSnapshot: CatalogSnapshot = {
  schemaVersion: 1,
  client: 'std',
  catalogVersion: 'loading',
  generatedAt: '',
  contentHash: '',
  source: '',
  stats: { maps: 0, bosses: 0, drops: 0, uniqueItems: 0 },
  maps: [],
  items: [],
};

const CATALOG_SCRIPT_ID = 'jx3-catalog-data';
const GZIP_PAYLOAD_PREFIX = 'gz:';
const SNAPSHOT_CACHE = new Map<string, CatalogSnapshot>();
const BACKGROUND_CHECKED = new Set<string>();

/**
 * Embedded offline payloads are gzip-compressed base64 (build-offline.mjs);
 * plain JSON is accepted unchanged so previously distributed files keep working.
 */
export async function decodeCatalogPayload(payload: string): Promise<string> {
  if (!payload.startsWith(GZIP_PAYLOAD_PREFIX)) return payload;
  try {
    const binary = Uint8Array.from(atob(payload.slice(GZIP_PAYLOAD_PREFIX.length)), (char) => char.charCodeAt(0));
    return await new Response(new Blob([binary]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  } catch {
    throw new Error('内嵌数据目录解压失败。');
  }
}

async function parseCatalogPayload(payload: string): Promise<CatalogSnapshot> {
  let text: string;
  try {
    text = await decodeCatalogPayload(payload);
  } catch (error) {
    throw error instanceof Error && error.message === '内嵌数据目录解压失败。' ? error : new Error('数据目录 JSON 解析失败。');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('数据目录 JSON 解析失败。');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('数据目录结构无效。');
  const snapshot = parsed as Partial<CatalogSnapshot>;
  if (
    snapshot.schemaVersion !== 1
    || (snapshot.client !== 'std' && snapshot.client !== 'origin')
    || !Array.isArray(snapshot.maps)
    || !Array.isArray(snapshot.items)
  ) {
    throw new Error('数据目录版本或结构不受支持。');
  }
  return hydrateCatalogSnapshot(snapshot);
}

/**
 * 对比远端 manifest 与当前本地缓存，有更新时绕过 HTTP 缓存拉取最新数据包、校验哈希并写入缓存。
 * 返回 true 表示已静默升级并派发 `jx3-catalog-updated` 事件。
 */
export async function checkCatalogBackgroundUpdate(
  client: 'std' | 'origin',
  currentSnapshot: CatalogSnapshot,
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const manifestUrl = new URL(`./data/manifest.${client}.json?t=${Date.now()}`, window.location.href);
    const manifestRes = await fetch(manifestUrl, { cache: 'no-store' });
    if (!manifestRes.ok) return false;
    const manifest = (await manifestRes.json()) as { contentHash?: string; catalogVersion?: string };

    const manifestHash = typeof manifest.contentHash === 'string' && manifest.contentHash.length > 0
      ? manifest.contentHash
      : '';
    const manifestVersion = typeof manifest.catalogVersion === 'string' && manifest.catalogVersion.length > 0
      ? manifest.catalogVersion
      : '';

    // 若 manifest 含 contentHash，仅以 contentHash 为准（避免同日重分类/修正数据但日期版本相同时漏更）；
    // 仅当 manifest 缺 contentHash 时，才回退比较 catalogVersion。
    if (manifestHash) {
      if (manifestHash === currentSnapshot.contentHash) return false;
    } else if (!manifestVersion || manifestVersion === currentSnapshot.catalogVersion) {
      return false;
    }

    const cacheBuster = encodeURIComponent(manifestHash || String(Date.now()));
    const catalogUrl = new URL(`./data/catalog.${client}.json?v=${cacheBuster}`, window.location.href);
    const catalogRes = await fetch(catalogUrl, { cache: 'no-store' });
    if (!catalogRes.ok) return false;

    const newSnapshot = await parseCatalogPayload(await catalogRes.text());
    if (newSnapshot.client !== client) return false;
    if (manifestHash && newSnapshot.contentHash !== manifestHash) return false;
    if (newSnapshot.contentHash === currentSnapshot.contentHash) return false;

    SNAPSHOT_CACHE.set(client, newSnapshot);
    await saveOfficialCatalogCache(client, newSnapshot);

    window.dispatchEvent(
      new CustomEvent('jx3-catalog-updated', {
        detail: { client, catalogVersion: newSnapshot.catalogVersion, snapshot: newSnapshot },
      }),
    );
    return true;
  } catch {
    // 忽略后台静默校验网络错误
    return false;
  }
}

function scheduleCatalogBackgroundCheck(client: 'std' | 'origin', currentSnapshot: CatalogSnapshot): void {
  if (BACKGROUND_CHECKED.has(client) || typeof window === 'undefined') return;
  BACKGROUND_CHECKED.add(client);

  const runCheck = () => {
    void checkCatalogBackgroundUpdate(client, currentSnapshot);
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(runCheck, { timeout: 3000 });
  } else {
    setTimeout(runCheck, 1000);
  }
}

/**
 * Loads the catalog outside the initial JavaScript module graph. Offline
 * builds provide the same payload in an application/json script node; the
 * hosted app reads the public data file instead.
 */
export async function loadCatalogSnapshot(client: 'std' | 'origin' = 'std'): Promise<CatalogSnapshot> {
  const cached = SNAPSHOT_CACHE.get(client);
  if (cached) return cached;

  if (typeof document !== 'undefined') {
    const embedded = document.getElementById(`${CATALOG_SCRIPT_ID}-${client}`)
      ?? (client === 'std' ? document.getElementById(CATALOG_SCRIPT_ID) : null);
    if (embedded?.textContent) {
      const parsed = await parseCatalogPayload(embedded.textContent);
      SNAPSHOT_CACHE.set(client, parsed);
      return parsed;
    }
  }

  if (typeof window === 'undefined') throw new Error('只能在浏览器中加载数据目录。');

  // 1. 优先尝试从本地 IndexedDB 缓存读取，实现 0 延迟秒开
  const localCached = await loadOfficialCatalogCache(client).catch(() => null);
  if (localCached) {
    SNAPSHOT_CACHE.set(client, localCached);
    scheduleCatalogBackgroundCheck(client, localCached);
    return localCached;
  }

  // 2. 首次打开或本地无缓存时走网络请求，成功后异步写入本地 IndexedDB
  const url = new URL(`./data/catalog.${client}.json`, window.location.href);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`数据目录请求失败（HTTP ${response.status}）。`);
  const parsed = await parseCatalogPayload(await response.text());
  SNAPSHOT_CACHE.set(client, parsed);
  void saveOfficialCatalogCache(client, parsed);
  return parsed;
}

export function buildCatalogItems(snapshot: CatalogSnapshot = catalogSnapshot): CatalogItem[] {
  return snapshot.items;
}
