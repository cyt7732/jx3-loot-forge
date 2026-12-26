import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_NAME, APP_VERSION, CUSTOM_SCOPE_ID, type GameClient } from '../src/domain/constants';
import { createInitialWorkspace, stateMapFromWorkspace } from '../src/domain/state';
import type { CatalogSnapshot, ItemState, Workspace } from '../src/domain/types';
import { selectCatalogSnapshot } from '../src/storage/catalog';
import {
  executeDebouncedSave,
  handleWorkspaceInitialization,
  saveWorkspace,
} from '../src/storage/workspace';
import { buildCurrentSeasonProtection } from '../src/catalog';
import { CategoryTable } from '../src/ui/CategoryTable';
import { ChangelogDialog } from '../src/ui/ChangelogDialog';
import { LootForgeApp, sourceKey as lootForgeSourceKey } from '../src/ui/LootForgeApp';
import { ScopeTree } from '../src/ui/ScopeTree';
import { TopBar } from '../src/ui/TopBar';
import { handleAccessibleButtonKeyDown } from '../src/ui/hooks/keyboard';
import {
  createCatalogSessionCoordinator,
  DEBOUNCED_SAVE_DELAY_MS,
} from '../src/ui/hooks/useCatalogSession';
import { handleModalKeyDown, type FocusableElementLike, type ModalContainerLike } from '../src/ui/hooks/useModalFocusTrap';
import {
  countSelectedDungeons,
  createFocusedMapSet,
  deriveAvailableCategories,
  deriveCategoryWorkbenchSummaries,
  deriveDrawerItems,
  deriveScopedItems,
  deriveScopeStats,
  deriveZeroPriceActiveCount,
  formatCurrentScopeLabel,
  formatWorkbenchHeading,
  type ExportScopeContext,
} from '../src/ui/hooks/useScopedWorkbench';
import type { CategorySummary, FocusedScope, ScopeLevelGroup, Toast, ViewItem } from '../src/ui/types';
import type { ChangelogEntry } from '../src/changelog';

function makeSnapshot(client: GameClient, version: string, hash = 'a'.repeat(64)): CatalogSnapshot {
  return {
    schemaVersion: 1,
    client,
    catalogVersion: version,
    generatedAt: '2026-12-26T00:00:00.000Z',
    contentHash: hash,
    source: 'test',
    stats: { maps: 1, bosses: 1, drops: 1, uniqueItems: 1 },
    maps: [
      {
        mapId: client === 'std' ? 101 : 201,
        name: client === 'std' ? '测试旗舰副本' : '测试缘起副本',
        expansion: client === 'std' ? '丝路风语' : '剑胆琴心',
        difficulty: '25人普通',
        bossNames: ['测试首领'],
        itemIds: [`item-${client}`],
      },
    ],
    items: [
      {
        id: `item-${client}`,
        name: `测试掉落-${client}`,
        category: 'equipment',
        sources: [
          {
            mapId: client === 'std' ? 101 : 201,
            mapName: client === 'std' ? '测试旗舰副本' : '测试缘起副本',
            expansion: client === 'std' ? '丝路风语' : '剑胆琴心',
            difficulty: '25人普通',
            bossName: '测试首领',
          },
        ],
      },
    ],
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('UI Components Regression Tests', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    vi.useRealTimers();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  describe('ChangelogDialog current-version badge', () => {
    const sampleEntries: ChangelogEntry[] = [
      {
        version: APP_VERSION,
        date: '2026-12-26',
        summary: '当前最新版本说明。',
        sections: [{ title: 'Added', items: ['新增功能 A'] }],
      },
      {
        version: '1.6.4',
        date: '2026-11-16',
        summary: '旧版本修复说明。',
        sections: [{ title: 'Fixed', items: ['修复旧问题 B'] }],
      },
      {
        version: '1.5.0',
        date: '2026-10-01',
        summary: '更早历史版本。',
        sections: [{ title: 'Changed', items: ['调整项 C'] }],
      },
    ];

    it('does NOT render "当前版本" badge when viewing a single older version', () => {
      const html = renderToStaticMarkup(
        createElement(ChangelogDialog, {
          onClose: () => undefined,
          entries: sampleEntries,
          initialSelection: '1.6.4',
        }),
      );

      expect(html).toContain('v1.6.4');
      expect(html).toContain('旧版本修复说明。');
      expect(html).not.toContain('cl-current-badge');
      expect(html).not.toContain('当前版本');
    });

    it('renders "当前版本" badge ONLY for APP_VERSION when viewing latest', () => {
      const html = renderToStaticMarkup(
        createElement(ChangelogDialog, {
          onClose: () => undefined,
          entries: sampleEntries,
          initialSelection: 'latest',
        }),
      );

      expect(html).toContain(`v${APP_VERSION}`);
      expect(html.match(/cl-current-badge/gu)).toHaveLength(1);
      expect(html.match(/当前版本/gu)).toHaveLength(1);
    });

    it('renders "当前版本" badge ONLY once (on APP_VERSION) when viewing all versions', () => {
      const html = renderToStaticMarkup(
        createElement(ChangelogDialog, {
          onClose: () => undefined,
          entries: sampleEntries,
          initialSelection: 'all',
        }),
      );

      expect(html).toContain(`v${APP_VERSION}`);
      expect(html).toContain('v1.6.4');
      expect(html).toContain('v1.5.0');
      expect(html.match(/cl-current-badge/gu)).toHaveLength(1);
      expect(html.match(/当前版本/gu)).toHaveLength(1);
    });
  });

  describe('TopBar bundled logo asset', () => {
    it('uses Vite-imported logo asset instead of hardcoded ./logo.jpg', () => {
      const snapshot = makeSnapshot('std', 'data.旗舰_丝路风语_v4_260830');
      const html = renderToStaticMarkup(
        createElement(TopBar, {
          client: 'std',
          activeSnapshot: snapshot,
          catalogIndexed: true,
          theme: 'dark',
          undoAvailable: false,
          hasScope: true,
          currentScopeLabel: '✨ 用户自定义',
          exportMenuOpen: false,
          exportMenuRef: { current: null },
          onSwitchClient: () => undefined,
          onUndo: () => undefined,
          onToggleTheme: () => undefined,
          onOpenDialog: () => undefined,
          onImportConfig: () => undefined,
          onExport: () => undefined,
          onToggleExportMenu: () => undefined,
        }),
      );

      expect(html).toContain(`alt="${APP_NAME}"`);
      expect(html).toContain('class="brand-logo"');
      expect(html).not.toContain('src="./logo.jpg"');
      expect(html).toMatch(/class="brand-logo"\s+src="[^"]+"/u);
    });
  });

  describe('LootForgeApp shell SSR & compatibility exports', () => {
    it('re-exports sourceKey for backward compatibility and renders fixed heading and 5-step wizard tooltips', () => {
      expect(lootForgeSourceKey(101, '骆耀阳')).toBe('101:%E9%AA%86%E8%80%80%E9%98%B3');

      const html = renderToStaticMarkup(createElement(LootForgeApp));
      // 默认仅勾选 CUSTOM_SCOPE_ID，不应误显示「已选 1 个副本」
      expect(html).toContain('已选范围 · 分类策略直选（已选用户自定义）');
      expect(html).not.toContain('已选 1 个副本');
      // 两处配置向导按钮 tooltip 均为「回答 5 步问题」而非「回答 3 步问题」
      expect(html.match(/回答 5 步问题/gu)).toHaveLength(2);
      expect(html).not.toContain('回答 3 步问题');
      // 品牌 Logo 不再硬编码 ./logo.jpg
      expect(html).not.toContain('src="./logo.jpg"');
    });
  });

  describe('ScopeTree & CategoryTable rendering and keyboard accessibility', () => {
    const sampleLevelGroups: ScopeLevelGroup[] = [
      {
        id: 'lv-130',
        era: 'wei',
        eraName: '炜历',
        level: 130,
        name: '丝路风语',
        title: '丝路风语',
        label: '『丝路风语』（炜历 Lv.130）',
        expansions: ['丝路风语'],
        levelMatches: true,
        maps: [
          {
            mapId: 101,
            name: '一之窟',
            expansion: '丝路风语',
            difficulty: '25人普通',
            bossNames: ['骆耀阳'],
            itemIds: ['item-1'],
          },
        ],
        difficultyGroups: [
          {
            id: '25-normal',
            name: '25人普通',
            label: '25人普通',
            difficulties: ['25人普通'],
            maps: [
              {
                mapId: 101,
                name: '一之窟',
                expansion: '丝路风语',
                difficulty: '25人普通',
                bossNames: ['骆耀阳'],
                itemIds: ['item-1'],
              },
            ],
          },
        ],
      },
    ];

    it('renders ScopeTree with accessible custom-scope-row button semantics', () => {
      const html = renderToStaticMarkup(
        createElement(ScopeTree, {
          levelGroups: sampleLevelGroups,
          client: 'std',
          searchActive: false,
          selectedMaps: new Set<number>([CUSTOM_SCOPE_ID, 101]),
          selectedBosses: new Set<string>(),
          focusedScope: { type: 'all' },
          customCount: 40,
          setFocusedScope: () => undefined,
          onToggleMap: () => undefined,
          onToggleBoss: () => undefined,
          onToggleMapGroup: () => undefined,
        }),
      );

      expect(html).toContain('class="custom-scope-row "');
      expect(html).toContain('role="button"');
      expect(html).toContain('tabIndex="0"'.toLowerCase());
      expect(html).toContain('40 项');
      expect(html).toContain('一之窟');
    });

    it('renders CategoryTable with accessible cat-info-cell button semantics and summary counts', () => {
      const summaries: CategorySummary[] = [
        {
          category: 'equipment',
          total: 12,
          skipLootCount: 2,
          autoSellCount: 8,
          protectCount: 1,
          noneCount: 3,
        },
      ];

      const html = renderToStaticMarkup(
        createElement(CategoryTable, {
          summaries,
          expandedCategory: null,
          onExpandCategory: () => undefined,
          onApplyAction: () => undefined,
          drawerQuery: '',
          drawerStateView: 'all',
          drawerItems: [],
          visibleDrawerItems: [],
          currentDrawerPage: 1,
          drawerTotalPages: 1,
          drawerSort: null,
          stateMap: new Map<string, ItemState>(),
          customOverrides: new Set<string>(),
          catalogIdSet: new Set<string>(),
          customScopeActive: false,
          onDrawerQueryChange: () => undefined,
          onDrawerStateViewChange: () => undefined,
          onCollapse: () => undefined,
          onPageChange: () => undefined,
          onDrawerSortChange: () => undefined,
          onToggleItem: () => undefined,
          onSetDisposition: () => undefined,
          onRemoveCustomOverride: () => undefined,
          onRemoveHistoricalState: () => undefined,
        }),
      );

      expect(html).toContain('class="col-cat cat-info-cell"');
      expect(html).toContain('role="button"');
      expect(html).toContain('tabindex="0"');
      expect(html).toContain('装备');
      expect(html).toContain('▾ 明细');
    });

    it('triggers activation on Enter and Space (preventing Space scroll) while ignoring other keys and nested bubbling', () => {
      const onActivate = vi.fn();
      const selfNode = {} as EventTarget;
      const nestedChildNode = {} as EventTarget;

      // Enter triggers activation
      const enterPrevent = vi.fn();
      expect(handleAccessibleButtonKeyDown(
        { key: 'Enter', preventDefault: enterPrevent, target: selfNode, currentTarget: selfNode },
        onActivate,
      )).toBe(true);
      expect(onActivate).toHaveBeenCalledTimes(1);
      expect(enterPrevent).toHaveBeenCalledTimes(1);

      // Space triggers activation and prevents page scroll
      const spacePrevent = vi.fn();
      expect(handleAccessibleButtonKeyDown(
        { key: ' ', preventDefault: spacePrevent, target: selfNode, currentTarget: selfNode },
        onActivate,
      )).toBe(true);
      expect(onActivate).toHaveBeenCalledTimes(2);
      expect(spacePrevent).toHaveBeenCalledTimes(1);

      // Unrelated keys do nothing
      const tabPrevent = vi.fn();
      expect(handleAccessibleButtonKeyDown(
        { key: 'Tab', preventDefault: tabPrevent, target: selfNode, currentTarget: selfNode },
        onActivate,
      )).toBe(false);
      expect(onActivate).toHaveBeenCalledTimes(2);
      expect(tabPrevent).not.toHaveBeenCalled();

      // Nested interactive child (e.g. .tree-check button inside .custom-scope-row) is ignored on bubble
      const childSpacePrevent = vi.fn();
      expect(handleAccessibleButtonKeyDown(
        { key: ' ', preventDefault: childSpacePrevent, target: nestedChildNode, currentTarget: selfNode },
        onActivate,
      )).toBe(false);
      expect(onActivate).toHaveBeenCalledTimes(2);
      expect(childSpacePrevent).not.toHaveBeenCalled();
    });

    it('traps Tab/Shift+Tab inside modal and closes on Escape', () => {
      const first: FocusableElementLike = { focus: vi.fn() };
      const last: FocusableElementLike = { focus: vi.fn() };
      const modal: ModalContainerLike = {
        focus: vi.fn(),
        querySelectorAll: () => [first, last],
        contains: (node) => node === first || node === last || node === modal,
      };
      const onClose = vi.fn();

      // Escape closes
      const escPrevent = vi.fn();
      expect(handleModalKeyDown({ key: 'Escape', shiftKey: false, preventDefault: escPrevent }, modal, onClose, first)).toBe(true);
      expect(escPrevent).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);

      // Tab on last wraps to first
      const tabPrevent = vi.fn();
      expect(handleModalKeyDown({ key: 'Tab', shiftKey: false, preventDefault: tabPrevent }, modal, onClose, last)).toBe(true);
      expect(tabPrevent).toHaveBeenCalledTimes(1);
      expect(first.focus).toHaveBeenCalledTimes(1);

      // Shift+Tab on first wraps to last
      const shiftTabPrevent = vi.fn();
      expect(handleModalKeyDown({ key: 'Tab', shiftKey: true, preventDefault: shiftTabPrevent }, modal, onClose, first)).toBe(true);
      expect(shiftTabPrevent).toHaveBeenCalledTimes(1);
      expect(last.focus).toHaveBeenCalledTimes(1);
    });
  });

  describe('switchClient race protection & debounced save isolation', () => {
    function setupMockEnvironment() {
      const storage = new Map<string, string>();
      const mockWindow = {
        localStorage: {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => { storage.set(key, value); },
          removeItem: (key: string) => { storage.delete(key); },
          clear: () => { storage.clear(); },
        },
      };
      (globalThis as unknown as { window?: typeof mockWindow }).window = mockWindow;
      return { storage };
    }

    it('isolates slow client switch (>300ms): flushes old std workspace to std, never writes std workspace into origin, and resets undoWorkspace', async () => {
      vi.useFakeTimers();
      const { storage } = setupMockEnvironment();

      const stdSnapshot = makeSnapshot('std', 'data.旗舰_丝路风语_v4_260830', '1'.repeat(64));
      const originSnapshot = makeSnapshot('origin', 'data.缘起_剑胆琴心_v1_260917', '2'.repeat(64));

      // Pre-populate distinct origin workspace in localStorage
      const existingOriginWs: Workspace = {
        ...createInitialWorkspace(originSnapshot.catalogVersion),
        selectedMapIds: [CUSTOM_SCOPE_ID, 201],
      };
      saveWorkspace(existingOriginWs, 'origin');

      // Current std workspace with unsaved changes
      const stdWs: Workspace = {
        ...createInitialWorkspace(stdSnapshot.catalogVersion),
        selectedMapIds: [CUSTOM_SCOPE_ID, 101],
      };

      const originDeferred = createDeferred<CatalogSnapshot>();
      const persistedClients: GameClient[] = [];
      const toasts: NonNullable<Toast>[] = [];
      let committedClient: GameClient = 'std';
      let committedWorkspace: Workspace = stdWs;
      let committedSnapshot: CatalogSnapshot = stdSnapshot;
      let undoWorkspace: Workspace | null = createInitialWorkspace('prev-undo');
      let expandedCategory: string | null = 'equipment';
      let drawerQuery = '剑';
      let drawerPage = 3;
      let importDraft: object | null = { filename: 'old.us.jx3dat' };
      let focusedScope: FocusedScope = { type: 'map', mapId: 101, name: '测试旗舰副本', difficulty: '25人普通' };

      const coordinator = createCatalogSessionCoordinator({
        initialClient: 'std',
        loadCatalogSnapshot: (target) => (target === 'origin' ? originDeferred.promise : Promise.resolve(stdSnapshot)),
        loadCatalogOverride: async () => null,
        selectCatalogSnapshot,
        handleWorkspaceInitialization,
        saveWorkspace,
        executeDebouncedSave,
        persistClientSelection: (target) => { persistedClients.push(target); },
        onCommit: (payload) => {
          committedClient = payload.client;
          committedWorkspace = payload.workspace;
          committedSnapshot = payload.activeSnapshot;
        },
        onSwitchingChange: () => undefined,
        onResetTransientState: () => {
          undoWorkspace = null;
          expandedCategory = null;
          drawerQuery = '';
          drawerPage = 1;
          importDraft = null;
          focusedScope = { type: 'all' };
        },
        onNotify: (notif) => { toasts.push(notif); },
      });

      // Schedule a pending debounced save on std right before switching
      coordinator.scheduleDebouncedSave(stdWs, true, true, 'std');

      // Start slow switch std -> origin
      const switchPromise = coordinator.switchClient('origin', {
        currentClient: 'std',
        workspace: stdWs,
        hydrated: true,
        persistenceEnabled: true,
      });

      // Immediately after switch starts: std workspace was flushed to std key, switching is active
      expect(coordinator.getIsSwitching()).toBe(true);
      expect(JSON.parse(storage.get('jx3-loot-forge:workspace:v1')!).selectedMapIds).toEqual([CUSTOM_SCOPE_ID, 101]);

      // Advance well beyond 300ms debounce window while origin snapshot is still loading
      coordinator.scheduleDebouncedSave(stdWs, true, true, 'origin');
      await vi.advanceTimersByTimeAsync(DEBOUNCED_SAVE_DELAY_MS + 500);

      // Critical invariant: origin localStorage MUST NOT have been overwritten by std workspace!
      expect(JSON.parse(storage.get('jx3-loot-forge:workspace:v1:origin')!).selectedMapIds).toEqual([CUSTOM_SCOPE_ID, 201]);
      expect(committedClient).toBe('std');

      // Now origin finishes loading
      originDeferred.resolve(originSnapshot);
      const result = await switchPromise;

      expect(result).toEqual({ status: 'switched', client: 'origin' });
      expect(coordinator.getIsSwitching()).toBe(false);
      expect(committedClient).toBe('origin');
      expect(committedSnapshot.catalogVersion).toBe(originSnapshot.catalogVersion);
      expect(committedWorkspace.selectedMapIds).toEqual([CUSTOM_SCOPE_ID, 201]);
      expect(persistedClients).toEqual(['origin']);

      // All transient UI states (including undoWorkspace) must be reset
      expect(undoWorkspace).toBeNull();
      expect(expandedCategory).toBeNull();
      expect(drawerQuery).toBe('');
      expect(drawerPage).toBe(1);
      expect(importDraft).toBeNull();
      expect(focusedScope).toEqual({ type: 'all' });
      expect(toasts.at(-1)?.tone).toBe('success');
    });

    it('drops stale slow origin response on rapid clicks std -> origin -> std', async () => {
      vi.useFakeTimers();
      setupMockEnvironment();

      const stdSnapshot = makeSnapshot('std', 'data.旗舰_丝路风语_v4_260830', '1'.repeat(64));
      const originSnapshot = makeSnapshot('origin', 'data.缘起_剑胆琴心_v1_260917', '2'.repeat(64));

      const stdWs: Workspace = {
        ...createInitialWorkspace(stdSnapshot.catalogVersion),
        selectedMapIds: [CUSTOM_SCOPE_ID, 101],
      };
      const originWs: Workspace = {
        ...createInitialWorkspace(originSnapshot.catalogVersion),
        selectedMapIds: [CUSTOM_SCOPE_ID, 201],
      };
      saveWorkspace(stdWs, 'std');
      saveWorkspace(originWs, 'origin');

      const slowOrigin = createDeferred<CatalogSnapshot>();
      const fastStd = createDeferred<CatalogSnapshot>();

      let committedClient: GameClient = 'std';
      let committedSnapshot: CatalogSnapshot = stdSnapshot;
      let committedWorkspace: Workspace = stdWs;
      let resetCount = 0;
      const toasts: NonNullable<Toast>[] = [];

      const coordinator = createCatalogSessionCoordinator({
        initialClient: 'std',
        loadCatalogSnapshot: (target) => (target === 'origin' ? slowOrigin.promise : fastStd.promise),
        loadCatalogOverride: async () => null,
        selectCatalogSnapshot,
        handleWorkspaceInitialization,
        saveWorkspace,
        executeDebouncedSave,
        persistClientSelection: () => undefined,
        onCommit: (payload) => {
          committedClient = payload.client;
          committedSnapshot = payload.activeSnapshot;
          committedWorkspace = payload.workspace;
        },
        onSwitchingChange: () => undefined,
        onResetTransientState: () => { resetCount += 1; },
        onNotify: (notif) => { toasts.push(notif); },
      });

      // Click 1: std -> origin (slow)
      const firstSwitch = coordinator.switchClient('origin', {
        currentClient: 'std',
        workspace: stdWs,
        hydrated: true,
        persistenceEnabled: true,
      });

      // Click 2 before origin settles: origin -> std (fast)
      const secondSwitch = coordinator.switchClient('std', {
        currentClient: 'std',
        workspace: stdWs,
        hydrated: true,
        persistenceEnabled: true,
      });

      // Resolve second request (std) first
      fastStd.resolve(stdSnapshot);
      const secondResult = await secondSwitch;
      expect(secondResult).toEqual({ status: 'switched', client: 'std' });
      expect(committedClient).toBe('std');
      expect(committedSnapshot.client).toBe('std');
      expect(committedWorkspace.selectedMapIds).toEqual([CUSTOM_SCOPE_ID, 101]);
      expect(resetCount).toBe(1);

      // Now stale first request (origin) finally resolves late -> MUST BE DISCARDED
      slowOrigin.resolve(originSnapshot);
      const firstResult = await firstSwitch;
      expect(firstResult).toEqual({ status: 'stale' });
      expect(committedClient).toBe('std');
      expect(committedSnapshot.client).toBe('std');
      expect(committedWorkspace.selectedMapIds).toEqual([CUSTOM_SCOPE_ID, 101]);
      expect(resetCount).toBe(1);
      expect(toasts).toHaveLength(1);
      expect(toasts[0].message).toContain('旗舰正式服');
    });

    it('keeps current client intact and re-enables switching if target catalog load fails', async () => {
      setupMockEnvironment();

      const stdSnapshot = makeSnapshot('std', 'data.旗舰_丝路风语_v4_260830', '1'.repeat(64));
      const stdWs = createInitialWorkspace(stdSnapshot.catalogVersion);
      let committedClient: GameClient = 'std';
      const switchingStates: boolean[] = [];
      const toasts: NonNullable<Toast>[] = [];

      const coordinator = createCatalogSessionCoordinator({
        initialClient: 'std',
        loadCatalogSnapshot: async () => { throw new Error('网络中断'); },
        loadCatalogOverride: async () => null,
        selectCatalogSnapshot,
        handleWorkspaceInitialization,
        saveWorkspace,
        executeDebouncedSave,
        persistClientSelection: () => undefined,
        onCommit: (payload) => { committedClient = payload.client; },
        onSwitchingChange: (flag) => { switchingStates.push(flag); },
        onResetTransientState: () => undefined,
        onNotify: (notif) => { toasts.push(notif); },
      });

      const result = await coordinator.switchClient('origin', {
        currentClient: 'std',
        workspace: stdWs,
        hydrated: true,
        persistenceEnabled: true,
      });

      expect(result.status).toBe('error');
      expect(committedClient).toBe('std');
      expect(coordinator.getCommittedClient()).toBe('std');
      expect(coordinator.getIsSwitching()).toBe(false);
      expect(switchingStates).toEqual([true, false]);
      expect(toasts).toEqual([{ tone: 'error', message: '切换客户端失败：网络中断' }]);
    });
  });

  describe('useScopedWorkbench pure derivation helpers', () => {
    const viewItems: ViewItem[] = [
      {
        id: 'eq-old-1',
        name: '旧本武器',
        category: 'equipment',
        itemLevel: 700,
        sources: [{ mapId: 101, mapName: '烛龙殿', expansion: '巴蜀风云', difficulty: '25人英雄', bossName: '乌蒙贵' }],
        isCustom: false,
        customOverride: false,
        systemSeed: false,
        historical: false,
      },
      {
        id: 'eq-zero-2',
        name: '单刷零金装',
        category: 'equipment',
        itemLevel: 700,
        hasZeroPriceVariant: true,
        sources: [
          { mapId: 101, mapName: '烛龙殿', expansion: '巴蜀风云', difficulty: '25人英雄', bossName: '乌蒙贵' },
          { mapId: 102, mapName: '南诏皇宫', expansion: '巴蜀风云', difficulty: '25人英雄', bossName: '李倓' },
        ],
        isCustom: false,
        customOverride: false,
        systemSeed: false,
        historical: false,
      },
      {
        id: 'pet-1',
        name: '珍稀宠物',
        category: 'pet',
        sources: [{ mapId: 102, mapName: '南诏皇宫', expansion: '巴蜀风云', difficulty: '25人英雄', bossName: '李倓' }],
        isCustom: false,
        customOverride: false,
        systemSeed: false,
        historical: false,
      },
      {
        id: 'custom-1',
        name: '我的自定义物品',
        category: 'other',
        sources: [],
        isCustom: true,
        customOverride: true,
        systemSeed: false,
        historical: false,
      },
    ];

    const stateMap = stateMapFromWorkspace({
      ...createInitialWorkspace('test'),
      itemStates: [
        ['eq-old-1', { skipLoot: true, autoSell: true, protect: false }],
        ['eq-zero-2', { skipLoot: false, autoSell: true, protect: false }],
        ['pet-1', { skipLoot: false, autoSell: false, protect: true }],
        ['custom-1', { skipLoot: false, autoSell: false, protect: true }],
      ] as Array<[string, ItemState]>,
    });

    it('excludes CUSTOM_SCOPE_ID from selectedDungeonCount and formats workbench heading accurately', () => {
      const onlyCustom = new Set<number>([CUSTOM_SCOPE_ID]);
      expect(countSelectedDungeons(onlyCustom)).toBe(0);
      const customLabel = formatCurrentScopeLabel({ type: 'all' }, onlyCustom, new Set());
      expect(formatWorkbenchHeading({ type: 'all' }, customLabel, onlyCustom, new Set())).toBe(
        '已选范围 · 分类策略直选（已选用户自定义）',
      );

      const customAndTwoDungeons = new Set<number>([CUSTOM_SCOPE_ID, 101, 102]);
      expect(countSelectedDungeons(customAndTwoDungeons)).toBe(2);
      const twoLabel = formatCurrentScopeLabel({ type: 'all' }, customAndTwoDungeons, new Set());
      expect(formatWorkbenchHeading({ type: 'all' }, twoLabel, customAndTwoDungeons, new Set())).toBe(
        '已选范围 · 分类策略直选（已选 2 个副本）',
      );

      const withBosses = new Set<string>(['103:%E9%A6%96%E9%A2%86A']);
      const mixedLabel = formatCurrentScopeLabel({ type: 'all' }, customAndTwoDungeons, withBosses);
      expect(formatWorkbenchHeading({ type: 'all' }, mixedLabel, customAndTwoDungeons, withBosses)).toBe(
        '已选范围 · 分类策略直选（已选 2 个副本、1 个 Boss）',
      );

      const focused: FocusedScope = { type: 'map', mapId: 101, name: '烛龙殿', difficulty: '25人英雄' };
      const focusedLabel = formatCurrentScopeLabel(focused, customAndTwoDungeons, new Set());
      expect(formatWorkbenchHeading(focused, focusedLabel, customAndTwoDungeons, new Set())).toBe(
        '专属策略直选 · 烛龙殿 (25人英雄)',
      );
    });

    it('keeps scopedItems, availableCategories, scopeStats, categoryWorkbenchSummaries, zeroPriceActiveCount, and drawerItems strictly consistent', () => {
      const selectedMaps = new Set<number>([CUSTOM_SCOPE_ID, 101, 102]);
      const selectedBosses = new Set<string>();
      const protection = buildCurrentSeasonProtection([], [], 'std', selectedMaps, selectedBosses);
      const exportContext: ExportScopeContext = {
        hasScope: true,
        selectedMaps,
        selectedBosses,
        currentSeasonProtection: protection,
      };

      const scopedItems = deriveScopedItems(viewItems, { type: 'all' }, null, exportContext);
      expect(scopedItems).toHaveLength(4);

      const availableCategories = deriveAvailableCategories(scopedItems);
      expect(availableCategories).toEqual(['equipment', 'pet', 'other']);

      const stats = deriveScopeStats(scopedItems, stateMap);
      expect(stats).toEqual({
        skipLoot: 1,
        autoSell: 2,
        protect: 2,
        sourceLinks: 4,
        repeatedNames: 1,
      });

      const summaries = deriveCategoryWorkbenchSummaries(scopedItems, availableCategories, stateMap);
      const totalFromSummaries = summaries.reduce((sum, entry) => sum + entry.total, 0);
      const skipFromSummaries = summaries.reduce((sum, entry) => sum + entry.skipLootCount, 0);
      const sellFromSummaries = summaries.reduce((sum, entry) => sum + entry.autoSellCount, 0);
      const protectFromSummaries = summaries.reduce((sum, entry) => sum + entry.protectCount, 0);

      expect(totalFromSummaries).toBe(scopedItems.length);
      expect(skipFromSummaries).toBe(stats.skipLoot);
      expect(sellFromSummaries).toBe(stats.autoSell);
      expect(protectFromSummaries).toBe(stats.protect);

      // Zero-price active count on scopedItems
      expect(deriveZeroPriceActiveCount(scopedItems, stateMap, new Set(['custom-1']), true)).toBe(1);

      // Drawer items derived strictly from scopedItems
      const eqDrawerAll = deriveDrawerItems(scopedItems, stateMap, {
        expandedCategory: 'equipment',
        drawerQuery: '',
        drawerStateView: 'all',
        drawerSort: null,
      });
      expect(eqDrawerAll.map((item) => item.id)).toEqual(['eq-old-1', 'eq-zero-2']);

      const eqDrawerFiltered = deriveDrawerItems(scopedItems, stateMap, {
        expandedCategory: 'equipment',
        drawerQuery: '南诏',
        drawerStateView: 'configured',
        drawerSort: null,
      });
      expect(eqDrawerFiltered.map((item) => item.id)).toEqual(['eq-zero-2']);

      // Focused level scope uses pre-built focusedMapSet without per-item Set allocations
      const levelScope: FocusedScope = {
        type: 'level',
        id: 'lv-80',
        name: '巴蜀风云',
        level: 80,
        mapIds: [101],
      };
      const focusedMapSet = createFocusedMapSet(levelScope);
      expect(focusedMapSet?.has(101)).toBe(true);
      const levelItems = deriveScopedItems(viewItems, levelScope, focusedMapSet, exportContext);
      expect(levelItems.map((item) => item.id)).toEqual(['eq-old-1', 'eq-zero-2']);
      const levelSummaries = deriveCategoryWorkbenchSummaries(
        levelItems,
        deriveAvailableCategories(levelItems),
        stateMap,
      );
      expect(levelSummaries).toEqual([
        {
          category: 'equipment',
          total: 2,
          skipLootCount: 1,
          autoSellCount: 2,
          protectCount: 0,
          noneCount: 0,
        },
      ]);
    });
  });
});
