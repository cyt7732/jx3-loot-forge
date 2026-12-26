import { describe, expect, it } from 'vitest';
import { checkCatalogBackgroundUpdate } from '../src/catalog';
import {
  clearCatalogOverride,
  compactCatalogSnapshot,
  loadCatalogOverride,
  loadOfficialCatalogCache,
  parseCatalogDataPack,
  saveCatalogOverride,
  saveOfficialCatalogCache,
  type RawCatalogSnapshot,
} from '../src/storage/catalog';
import type { CatalogSnapshot } from '../src/domain/types';

function createMockSnapshot(client: 'std' | 'origin' = 'std', version = 'test-v1'): CatalogSnapshot {
  return {
    schemaVersion: 1,
    client,
    catalogVersion: version,
    generatedAt: '2026-11-02T00:00:00.000Z',
    contentHash: 'mock-hash',
    source: 'mock',
    stats: { maps: 1, bosses: 1, drops: 1, uniqueItems: 1 },
    maps: [{ mapId: 1, name: '测试副本', expansion: '测试版本', difficulty: '25人普通', bossNames: ['首领'], itemIds: ['物品1'] }],
    items: [{ id: '物品1', name: '物品1', category: 'equipment', sources: [{ mapId: 1, mapName: '测试副本', expansion: '测试版本', difficulty: '25人普通', bossName: '首领' }] }],
  };
}

describe('official catalog IndexedDB caching', () => {
  it('returns null gracefully when indexedDB is undefined in node environment', async () => {
    const cached = await loadOfficialCatalogCache('std');
    expect(cached).toBeNull();
  });

  it('completes write operation without throwing when indexedDB is undefined', async () => {
    const snapshot = createMockSnapshot('std');
    await expect(saveOfficialCatalogCache('std', snapshot)).resolves.toBeUndefined();
  });

  it('correctly saves and retrieves catalog snapshots using mock IndexedDB', async () => {
    const memoryStore = new Map<string, unknown>();

    const mockDb = {
      transaction: () => ({
        objectStore: () => ({
          get: (key: string) => {
            const req: { result: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
              result: memoryStore.get(key),
              onsuccess: null,
              onerror: null,
            };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          put: (val: unknown, key: string) => {
            memoryStore.set(key, val);
            const req: { result: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
              result: key,
              onsuccess: null,
              onerror: null,
            };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
        }),
      }),
      close: () => undefined,
    };

    const mockIndexedDB = {
      open: () => {
        const req: { result: typeof mockDb; onsuccess: (() => void) | null; onerror: (() => void) | null; onupgradeneeded: (() => void) | null } = {
          result: mockDb,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };

    // @ts-expect-error mock environment assignment
    globalThis.indexedDB = mockIndexedDB;

    try {
      const stdSnapshot = createMockSnapshot('std', 'data.旗舰_测试_v1_261102');
      const originSnapshot = createMockSnapshot('origin', 'data.缘起_测试_v1_261102');

      await saveOfficialCatalogCache('std', stdSnapshot);
      await saveOfficialCatalogCache('origin', originSnapshot);

      // 验证存入 IndexedDB 时已自动压缩为紧凑元组，读出时水合还原
      const rawStoredStd = memoryStore.get('official_catalog_std') as RawCatalogSnapshot;
      expect(Array.isArray(rawStoredStd.items[0].sources[0])).toBe(true);

      const retrievedStd = await loadOfficialCatalogCache('std');
      const retrievedOrigin = await loadOfficialCatalogCache('origin');

      expect(retrievedStd).toEqual(stdSnapshot);
      expect(retrievedOrigin).toEqual(originSnapshot);

      // 兼容旧版客户端遗留在 IndexedDB 中的对象格式缓存
      memoryStore.set('official_catalog_origin', originSnapshot);
      const legacyRetrievedOrigin = await loadOfficialCatalogCache('origin');
      expect(legacyRetrievedOrigin).toEqual(originSnapshot);

      // 验证损坏/不兼容数据结构能够被安全过滤
      memoryStore.set('official_catalog_std', { invalid: true });
      const corrupted = await loadOfficialCatalogCache('std');
      expect(corrupted).toBeNull();
    } finally {
      // @ts-expect-error clean up mock
      delete globalThis.indexedDB;
    }
  });
});

type MockRequest = { result: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null };

function installMockIndexedDB(memoryStore: Map<string, unknown>): () => void {
  const mockDb = {
    transaction: () => ({
      objectStore: () => ({
        get: (key: string) => {
          const req: MockRequest = { result: memoryStore.get(key), onsuccess: null, onerror: null };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
        put: (val: unknown, key: string) => {
          memoryStore.set(key, val);
          const req: MockRequest = { result: key, onsuccess: null, onerror: null };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
        delete: (key: string) => {
          memoryStore.delete(key);
          const req: MockRequest = { result: undefined, onsuccess: null, onerror: null };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      }),
    }),
    close: () => undefined,
  };

  const mockIndexedDB = {
    open: () => {
      const req: MockRequest & { onupgradeneeded: (() => void) | null } = { result: mockDb, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  // @ts-expect-error mock environment assignment
  globalThis.indexedDB = mockIndexedDB;
  return () => {
    // @ts-expect-error clean up mock
    delete globalThis.indexedDB;
  };
}

async function hashedSnapshot(client: 'std' | 'origin', generatedAt: string): Promise<CatalogSnapshot> {
  const snapshot: CatalogSnapshot = {
    schemaVersion: 1,
    client,
    catalogVersion: `data.${client === 'std' ? '旗舰' : '缘起'}_测试_v1_261105`,
    generatedAt,
    contentHash: '',
    source: 'mock',
    stats: { maps: 1, bosses: 1, drops: 1, uniqueItems: 1 },
    completeness: { status: 'complete', expectedMapCount: 1, fetchedMapCount: 1, metadataMissing: 0, metadataMismatch: 0, failures: [] },
    maps: [{ mapId: 1, name: '测试副本', expansion: '测试版本', difficulty: '25人普通', bossNames: ['首领'], itemIds: ['物品1'] }],
    items: [{ id: '物品1', name: '物品1', category: 'equipment', sources: [{ mapId: 1, mapName: '测试副本', expansion: '测试版本', difficulty: '25人普通', bossName: '首领' }] }],
  };
  const hashInput = JSON.stringify({ ...snapshot, catalogVersion: '', generatedAt: '', contentHash: '' });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hashInput));
  snapshot.contentHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return snapshot;
}

describe('per-client catalog override slots', () => {
  it('stores overrides in per-client slots and never leaks across clients', async () => {
    const cleanup = installMockIndexedDB(new Map());
    try {
      const stdSnapshot = await hashedSnapshot('std', '2026-11-05T00:00:00.000Z');
      const originSnapshot = await hashedSnapshot('origin', '2026-11-05T00:00:00.000Z');
      await saveCatalogOverride('std', stdSnapshot);
      await saveCatalogOverride('origin', originSnapshot);

      await expect(loadCatalogOverride('std')).resolves.toEqual(stdSnapshot);
      await expect(loadCatalogOverride('origin')).resolves.toEqual(originSnapshot);

      await clearCatalogOverride('std');
      await expect(loadCatalogOverride('std')).resolves.toBeNull();
      await expect(loadCatalogOverride('origin')).resolves.toEqual(originSnapshot);
    } finally {
      cleanup();
    }
  });

  it('rejects saving an override whose client does not match the slot', async () => {
    const cleanup = installMockIndexedDB(new Map());
    try {
      const stdSnapshot = await hashedSnapshot('std', '2026-11-05T00:00:00.000Z');
      await expect(saveCatalogOverride('origin', stdSnapshot)).rejects.toThrow('不支持的数据包版本');
      await expect(loadCatalogOverride('origin')).resolves.toBeNull();
    } finally {
      cleanup();
    }
  });

  it('reads a legacy single-slot std override without exposing it to the origin client', async () => {
    const memoryStore = new Map<string, unknown>();
    const cleanup = installMockIndexedDB(memoryStore);
    try {
      const legacy = await hashedSnapshot('std', '2026-11-04T00:00:00.000Z');
      memoryStore.set('std', legacy);

      await expect(loadCatalogOverride('std')).resolves.toEqual(legacy);
      await expect(loadCatalogOverride('origin')).resolves.toBeNull();

      await clearCatalogOverride('std');
      await expect(loadCatalogOverride('std')).resolves.toBeNull();
    } finally {
      cleanup();
    }
  });

  it('removes the legacy slot when saving a new std override', async () => {
    const memoryStore = new Map<string, unknown>();
    const cleanup = installMockIndexedDB(memoryStore);
    try {
      const legacy = await hashedSnapshot('std', '2026-11-04T00:00:00.000Z');
      memoryStore.set('std', legacy);

      const fresh = await hashedSnapshot('std', '2026-11-05T00:00:00.000Z');
      await saveCatalogOverride('std', fresh);

      expect(memoryStore.has('std')).toBe(false);
      await expect(loadCatalogOverride('std')).resolves.toEqual(fresh);
    } finally {
      cleanup();
    }
  });

  it('stores both compact and legacy overrides in compact form in IndexedDB and returns hydrated snapshots', async () => {
    const memoryStore = new Map<string, unknown>();
    const cleanup = installMockIndexedDB(memoryStore);
    try {
      // 1. 旧对象格式数据包：存入 IndexedDB 时自动紧凑存储，读出时水合且通过原哈希校验
      const legacy = await hashedSnapshot('std', '2026-11-05T00:00:00.000Z');
      await saveCatalogOverride('std', legacy);
      const storedLegacy = memoryStore.get('catalog_override_std') as RawCatalogSnapshot;
      expect(Array.isArray(storedLegacy.items[0].sources[0])).toBe(true);
      await expect(loadCatalogOverride('std')).resolves.toEqual(legacy);

      // 2. 新紧凑格式数据包：parseCatalogDataPack 水合 -> saveCatalogOverride 存紧凑 -> loadCatalogOverride 读水合
      const base = await hashedSnapshot('origin', '2026-12-21T00:00:00.000Z');
      const compactRaw = compactCatalogSnapshot(base);
      const hashInput = JSON.stringify({ ...compactRaw, catalogVersion: '', generatedAt: '', contentHash: '' });
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hashInput));
      compactRaw.contentHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

      const parsedHydrated = await parseCatalogDataPack(JSON.stringify(compactRaw), 'origin');
      expect(parsedHydrated.items[0].sources[0]).toEqual(base.items[0].sources[0]);

      await saveCatalogOverride('origin', parsedHydrated);
      const storedCompact = memoryStore.get('catalog_override_origin') as RawCatalogSnapshot;
      expect(Array.isArray(storedCompact.items[0].sources[0])).toBe(true);
      await expect(loadCatalogOverride('origin')).resolves.toEqual(parsedHydrated);
    } finally {
      cleanup();
    }
  });
});

async function compactHashedSnapshot(
  client: 'std' | 'origin',
  catalogVersion: string,
  itemName: string,
): Promise<RawCatalogSnapshot> {
  const snapshot: RawCatalogSnapshot = {
    schemaVersion: 1,
    client,
    catalogVersion,
    generatedAt: '2026-12-21T00:00:00.000Z',
    contentHash: '',
    source: 'mock',
    stats: { maps: 1, bosses: 1, drops: 1, uniqueItems: 1 },
    completeness: { status: 'complete', expectedMapCount: 1, fetchedMapCount: 1, metadataMissing: 0, metadataMismatch: 0, failures: [] },
    maps: [{ mapId: 1, name: '测试副本', expansion: '苍生铸世', difficulty: '25人普通', bossNames: ['首领'], itemIds: [itemName] }],
    items: [{ id: itemName, name: itemName, category: 'equipment', sources: [[1, 0]] }],
  };
  const hashInput = JSON.stringify({ ...snapshot, catalogVersion: '', generatedAt: '', contentHash: '' });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hashInput));
  snapshot.contentHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return snapshot;
}

describe('background catalog silent update check', () => {
  function installBrowserMocks(
    memoryStore: Map<string, unknown>,
    fetchImpl: typeof fetch,
  ): { events: CustomEvent[]; cleanup: () => void } {
    const cleanupIdb = installMockIndexedDB(memoryStore);
    const events: CustomEvent[] = [];
    const prevWindow = globalThis.window;
    const prevFetch = globalThis.fetch;

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        location: { href: 'https://loot.example.com/index.html' },
        dispatchEvent: (event: Event) => {
          events.push(event as CustomEvent);
          return true;
        },
      },
    });
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: fetchImpl,
    });

    return {
      events,
      cleanup: () => {
        cleanupIdb();
        if (prevWindow === undefined) {
          // @ts-expect-error restore missing window in node
          delete globalThis.window;
        } else {
          Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: prevWindow });
        }
        Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: prevFetch });
      },
    };
  }

  it('updates when catalogVersion is unchanged on same day but contentHash changed, bypassing HTTP cache', async () => {
    const memoryStore = new Map<string, unknown>();
    const oldRaw = await compactHashedSnapshot('std', 'data.旗舰_苍生铸世_v1_261221', '旧物品');
    const newRaw = await compactHashedSnapshot('std', 'data.旗舰_苍生铸世_v1_261221', '新物品');
    const currentHydrated = await parseCatalogDataPack(JSON.stringify(oldRaw), 'std');

    const requested: Array<{ url: string; init?: RequestInit }> = [];
    const { events, cleanup } = installBrowserMocks(memoryStore, (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requested.push({ url, init });
      if (url.includes('/data/manifest.std.json')) {
        return new Response(JSON.stringify({
          catalogVersion: newRaw.catalogVersion,
          contentHash: newRaw.contentHash,
        }), { status: 200 });
      }
      if (url.includes('/data/catalog.std.json')) {
        return new Response(JSON.stringify(newRaw), { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch);

    try {
      const updated = await checkCatalogBackgroundUpdate('std', currentHydrated);
      expect(updated).toBe(true);
      expect(requested).toHaveLength(2);
      expect(requested[1].url).toContain(`?v=${encodeURIComponent(newRaw.contentHash)}`);
      expect(requested[1].init?.cache).toBe('no-store');

      // 写入 IndexedDB 为紧凑形式，读出时已水合
      const rawStored = memoryStore.get('official_catalog_std') as RawCatalogSnapshot;
      expect(Array.isArray(rawStored.items[0].sources[0])).toBe(true);
      const cached = await loadOfficialCatalogCache('std');
      expect(cached?.contentHash).toBe(newRaw.contentHash);
      expect(cached?.items[0].sources[0]).toEqual({
        mapId: 1,
        mapName: '测试副本',
        expansion: '苍生铸世',
        difficulty: '25人普通',
        bossName: '首领',
      });

      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('jx3-catalog-updated');
      expect(events[0].detail.client).toBe('std');
      expect(events[0].detail.snapshot.contentHash).toBe(newRaw.contentHash);
    } finally {
      cleanup();
    }
  });

  it('skips when manifest contentHash matches currentSnapshot even if catalogVersion differs', async () => {
    const memoryStore = new Map<string, unknown>();
    const oldRaw = await compactHashedSnapshot('std', 'data.旗舰_苍生铸世_v1_261220', '同物品');
    const currentHydrated = await parseCatalogDataPack(JSON.stringify(oldRaw), 'std');

    const requested: string[] = [];
    const { events, cleanup } = installBrowserMocks(memoryStore, (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      return new Response(JSON.stringify({
        catalogVersion: 'data.旗舰_苍生铸世_v1_261221',
        contentHash: oldRaw.contentHash,
      }), { status: 200 });
    }) as typeof fetch);

    try {
      const updated = await checkCatalogBackgroundUpdate('std', currentHydrated);
      expect(updated).toBe(false);
      expect(requested).toHaveLength(1);
      expect(events).toHaveLength(0);
    } finally {
      cleanup();
    }
  });

  it('falls back to catalogVersion only when manifest lacks contentHash and guards against identical snapshot hash', async () => {
    const memoryStore = new Map<string, unknown>();
    const oldRaw = await compactHashedSnapshot('std', 'data.旗舰_苍生铸世_v1_261220', '旧物品');
    const sameContentDifferentVersionRaw: RawCatalogSnapshot = {
      ...oldRaw,
      catalogVersion: 'data.旗舰_苍生铸世_v1_261221',
    };
    const currentHydrated = await parseCatalogDataPack(JSON.stringify(oldRaw), 'std');

    let manifestVersion = oldRaw.catalogVersion;
    const requested: string[] = [];
    const { events, cleanup } = installBrowserMocks(memoryStore, (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.includes('/data/manifest.std.json')) {
        return new Response(JSON.stringify({ catalogVersion: manifestVersion }), { status: 200 });
      }
      return new Response(JSON.stringify(sameContentDifferentVersionRaw), { status: 200 });
    }) as typeof fetch);

    try {
      // 无 contentHash 且 catalogVersion 相同 -> 跳过
      const skipped = await checkCatalogBackgroundUpdate('std', currentHydrated);
      expect(skipped).toBe(false);
      expect(requested).toHaveLength(1);
      expect(events).toHaveLength(0);

      // 无 contentHash 但 catalogVersion 不同 -> 拉取后仍比对 contentHash，与当前相同则不触发更新
      manifestVersion = sameContentDifferentVersionRaw.catalogVersion;
      const unchanged = await checkCatalogBackgroundUpdate('std', currentHydrated);
      expect(unchanged).toBe(false);
      expect(requested).toHaveLength(3);
      expect(memoryStore.has('official_catalog_std')).toBe(false);
      expect(events).toHaveLength(0);
    } finally {
      cleanup();
    }
  });

  it('aborts update if fetched catalog contentHash disagrees with manifest.contentHash (stale CDN)', async () => {
    const memoryStore = new Map<string, unknown>();
    const oldRaw = await compactHashedSnapshot('std', 'data.旗舰_苍生铸世_v1_261220', '旧物品');
    const newRaw = await compactHashedSnapshot('std', 'data.旗舰_苍生铸世_v1_261221', '新物品');
    const currentHydrated = await parseCatalogDataPack(JSON.stringify(oldRaw), 'std');

    const { events, cleanup } = installBrowserMocks(memoryStore, (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/data/manifest.std.json')) {
        return new Response(JSON.stringify({
          catalogVersion: newRaw.catalogVersion,
          contentHash: newRaw.contentHash,
        }), { status: 200 });
      }
      // 模拟 CDN 误返回旧快照
      return new Response(JSON.stringify(oldRaw), { status: 200 });
    }) as typeof fetch);

    try {
      const updated = await checkCatalogBackgroundUpdate('std', currentHydrated);
      expect(updated).toBe(false);
      expect(memoryStore.has('official_catalog_std')).toBe(false);
      expect(events).toHaveLength(0);
    } finally {
      cleanup();
    }
  });
});
