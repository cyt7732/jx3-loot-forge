import { useCallback, useMemo, useState } from 'react';
import {
  buildCatalogItems,
  buildCurrentSeasonProtection,
  groupMapsByDifficulty,
  groupMapsByLevel,
  isProtectedByUncheckedCurrentSeason,
  type CurrentSeasonProtection,
} from '../../catalog';
import {
  CATEGORY_ORDER,
  CUSTOM_SCOPE_ID,
  DEFAULT_PROTECTED_ITEMS,
  type GameClient,
} from '../../domain/constants';
import {
  cloneState,
  normalizeItemName,
  shouldSkipZeroPriceAutoSell,
  stateMapFromWorkspace,
} from '../../domain/state';
import type {
  CatalogItem,
  CatalogSnapshot,
  CustomItem,
  ItemCategory,
  ItemState,
  Workspace,
} from '../../domain/types';
import { sourceKey } from '../display';
import { applyDrawerSort, DRAWER_PAGE_SIZE, type DrawerSort } from '../drawer-sort';
import type {
  CategorySummary,
  DrawerStateView,
  FocusedScope,
  ScopeLevelGroup,
  ViewItem,
} from '../types';

export type ExportScopeContext = {
  hasScope: boolean;
  selectedMaps: ReadonlySet<number>;
  selectedBosses: ReadonlySet<string>;
  currentSeasonProtection: CurrentSeasonProtection;
};

export type ScopeStats = {
  skipLoot: number;
  autoSell: number;
  protect: number;
  sourceLinks: number;
  repeatedNames: number;
};

export type DrawerFilterOptions = {
  expandedCategory: ItemCategory | null;
  drawerQuery: string;
  drawerStateView: DrawerStateView;
  drawerSort: DrawerSort;
};

export function isCustomOrHistoricalItem(item: Pick<ViewItem, 'isCustom' | 'customOverride' | 'historical'>): boolean {
  return Boolean(item.isCustom || item.customOverride || item.historical);
}

/** 统计已勾选的官方副本数量（严格排除 CUSTOM_SCOPE_ID） */
export function countSelectedDungeons(selectedMaps: ReadonlySet<number>): number {
  let count = 0;
  for (const id of selectedMaps) {
    if (id !== CUSTOM_SCOPE_ID) count += 1;
  }
  return count;
}

/** 将 level / difficulty 聚焦范围的 mapIds 提前构建为 Set，避免对每件物品重复 new Set() */
export function createFocusedMapSet(focusedScope: FocusedScope): ReadonlySet<number> | null {
  if (focusedScope.type === 'level' || focusedScope.type === 'difficulty') {
    return new Set(focusedScope.mapIds);
  }
  return null;
}

export function sourceMatchesRawSelectedMaps(
  item: Pick<ViewItem, 'sources'>,
  selectedMaps: ReadonlySet<number>,
  selectedBosses: ReadonlySet<string>,
): boolean {
  return item.sources.some(
    (source) => selectedMaps.has(source.mapId) || selectedBosses.has(sourceKey(source.mapId, source.bossName)),
  );
}

export function sourceMatchesExportScope(item: ViewItem, context: ExportScopeContext): boolean {
  const isCustomItem = isCustomOrHistoricalItem(item);
  if (!context.hasScope) return isCustomItem;
  if (context.selectedMaps.has(CUSTOM_SCOPE_ID) && isCustomItem) return true;
  if (!sourceMatchesRawSelectedMaps(item, context.selectedMaps, context.selectedBosses)) return false;
  return !isProtectedByUncheckedCurrentSeason(item, context.currentSeasonProtection);
}

export function sourceMatchesViewScope(
  item: ViewItem,
  focusedScope: FocusedScope,
  focusedMapSet: ReadonlySet<number> | null,
  exportContext: ExportScopeContext,
): boolean {
  if (focusedScope.type === 'custom') {
    return isCustomOrHistoricalItem(item);
  }
  if (focusedScope.type === 'level' || focusedScope.type === 'difficulty') {
    if (!focusedMapSet) return false;
    return item.sources.some((source) => focusedMapSet.has(source.mapId));
  }
  if (focusedScope.type === 'map') {
    return item.sources.some((source) => source.mapId === focusedScope.mapId);
  }
  if (focusedScope.type === 'boss') {
    return item.sources.some(
      (source) => source.mapId === focusedScope.mapId && source.bossName === focusedScope.bossName,
    );
  }
  return sourceMatchesExportScope(item, exportContext);
}

export function buildAllViewItems(
  activeCatalogItems: readonly CatalogItem[],
  customItems: readonly CustomItem[],
  customOverrides: ReadonlySet<string>,
  protectedSeedSet: ReadonlySet<string>,
  stateMap: ReadonlyMap<string, ItemState>,
): ViewItem[] {
  const byId = new Map<string, ViewItem>();
  for (const item of activeCatalogItems) {
    byId.set(item.id, {
      ...item,
      isCustom: false,
      customOverride: customOverrides.has(item.id),
      systemSeed: protectedSeedSet.has(item.id),
      historical: false,
    });
  }
  for (const custom of customItems) {
    const existing = byId.get(custom.id);
    if (existing) {
      byId.set(custom.id, {
        ...existing,
        category: custom.category ?? existing.category,
        isCustom: true,
        customOverride: true,
      });
    } else {
      byId.set(custom.id, {
        id: custom.id,
        name: custom.name,
        category: custom.category ?? 'other',
        subtype: custom.note ?? '自定义物品',
        sources: [],
        isCustom: true,
        customOverride: true,
        systemSeed: protectedSeedSet.has(custom.id),
        historical: false,
      });
    }
  }
  for (const [id, state] of stateMap) {
    if (!byId.has(id) && (state.skipLoot || state.autoSell || state.protect)) {
      byId.set(id, {
        id,
        name: id,
        category: 'unknown',
        subtype: '历史状态（已从当前目录移除）',
        sources: [],
        isCustom: false,
        customOverride: false,
        systemSeed: false,
        historical: true,
      });
    }
  }
  return [...byId.values()];
}

export function deriveScopedItems(
  allItems: readonly ViewItem[],
  focusedScope: FocusedScope,
  focusedMapSet: ReadonlySet<number> | null,
  exportContext: ExportScopeContext,
): ViewItem[] {
  return allItems.filter((item) => sourceMatchesViewScope(item, focusedScope, focusedMapSet, exportContext));
}

export function deriveAvailableCategories(scopedItems: readonly ViewItem[]): ItemCategory[] {
  const counts = Object.fromEntries(CATEGORY_ORDER.map((category) => [category, 0])) as Record<ItemCategory, number>;
  for (const item of scopedItems) {
    counts[item.category] += 1;
  }
  return CATEGORY_ORDER.filter((category) => counts[category] > 0);
}

export function deriveScopeStats(
  scopedItems: readonly ViewItem[],
  stateMap: ReadonlyMap<string, ItemState>,
): ScopeStats {
  let skipLoot = 0;
  let autoSell = 0;
  let protect = 0;
  let sourceLinks = 0;
  let repeatedNames = 0;
  for (const item of scopedItems) {
    const state = stateMap.get(item.id);
    if (state?.skipLoot) skipLoot += 1;
    if (state?.autoSell) autoSell += 1;
    if (state?.protect) protect += 1;
    sourceLinks += item.sources.length;
    if (item.sources.length > 1) repeatedNames += 1;
  }
  return { skipLoot, autoSell, protect, sourceLinks, repeatedNames };
}

export function deriveCategoryWorkbenchSummaries(
  scopedItems: readonly ViewItem[],
  availableCategories: readonly ItemCategory[],
  stateMap: ReadonlyMap<string, ItemState>,
): CategorySummary[] {
  const summaryMap = new Map<ItemCategory, CategorySummary>();
  for (const cat of availableCategories) {
    summaryMap.set(cat, {
      category: cat,
      total: 0,
      skipLootCount: 0,
      autoSellCount: 0,
      protectCount: 0,
      noneCount: 0,
    });
  }

  for (const item of scopedItems) {
    const entry = summaryMap.get(item.category);
    if (!entry) continue;
    entry.total += 1;
    const state = stateMap.get(item.id);
    if (state?.skipLoot) entry.skipLootCount += 1;
    if (state?.autoSell) entry.autoSellCount += 1;
    else if (state?.protect) entry.protectCount += 1;
    else entry.noneCount += 1;
  }

  return availableCategories
    .map((cat) => summaryMap.get(cat)!)
    .filter((summary) => summary && summary.total > 0);
}

export function deriveDrawerItems(
  scopedItems: readonly ViewItem[],
  stateMap: ReadonlyMap<string, ItemState>,
  options: DrawerFilterOptions,
): ViewItem[] {
  const { expandedCategory, drawerQuery, drawerStateView, drawerSort } = options;
  if (!expandedCategory) return [];
  const query = drawerQuery.trim().normalize('NFC');
  const filtered = scopedItems.filter((item) => {
    if (item.category !== expandedCategory) return false;
    if (
      query
      && !item.name.normalize('NFC').includes(query)
      && !item.sources.some((source) => `${source.expansion}${source.mapName}${source.bossName}`.includes(query))
    ) {
      return false;
    }
    const state = cloneState(stateMap.get(item.id));
    if (drawerStateView === 'configured' && !state.skipLoot && !state.autoSell && !state.protect) return false;
    if (drawerStateView === 'unconfigured' && (state.skipLoot || state.autoSell || state.protect)) return false;
    if (drawerStateView === 'protected' && !state.protect) return false;
    return true;
  });
  return applyDrawerSort(filtered, drawerSort);
}

export function deriveZeroPriceActiveCount(
  scopedItems: readonly ViewItem[],
  stateMap: ReadonlyMap<string, ItemState>,
  customOverrides: ReadonlySet<string>,
  hasZeroPriceCatalogItems: boolean,
): number {
  if (!hasZeroPriceCatalogItems) return 0;
  let count = 0;
  for (const item of scopedItems) {
    const state = stateMap.get(item.id);
    if (!state) continue;
    const isCustomPriority = Boolean(item.isCustom || item.customOverride || customOverrides.has(item.id) || item.historical);
    if (shouldSkipZeroPriceAutoSell(item, state, true, isCustomPriority)) {
      count += 1;
    }
  }
  return count;
}

export function formatCurrentScopeLabel(
  focusedScope: FocusedScope,
  selectedMaps: ReadonlySet<number>,
  selectedBosses: ReadonlySet<string>,
): string {
  if (focusedScope.type === 'custom') return '✨ 用户自定义物品';
  if (focusedScope.type === 'level') {
    const eraPart = focusedScope.eraName ? `${focusedScope.eraName} · ` : '';
    return `『${focusedScope.name}』${focusedScope.level !== null ? ` (${eraPart}Lv.${focusedScope.level})` : ''}`;
  }
  if (focusedScope.type === 'difficulty') return `『${focusedScope.levelName}』· ${focusedScope.label}`;
  if (focusedScope.type === 'map') return `${focusedScope.name} (${focusedScope.difficulty})`;
  if (focusedScope.type === 'boss') return `${focusedScope.mapName} · ${focusedScope.bossName}`;
  const hasScope = selectedMaps.size > 0 || selectedBosses.size > 0;
  if (!hasScope) return '尚未选择范围';
  const parts: string[] = [];
  if (selectedMaps.has(CUSTOM_SCOPE_ID)) parts.push('✨ 用户自定义');
  const dungeonCount = countSelectedDungeons(selectedMaps);
  if (dungeonCount > 0) parts.push(`${dungeonCount} 个副本`);
  if (selectedBosses.size > 0) parts.push(`${selectedBosses.size} 个 Boss`);
  return parts.length === 0 ? '尚未选择范围' : parts.join(' + ');
}

export function formatWorkbenchHeading(
  focusedScope: FocusedScope,
  currentScopeLabel: string,
  selectedMaps: ReadonlySet<number>,
  selectedBosses: ReadonlySet<string>,
): string {
  if (focusedScope.type !== 'all') {
    return `专属策略直选 · ${currentScopeLabel}`;
  }
  const hasScope = selectedMaps.size > 0 || selectedBosses.size > 0;
  if (!hasScope) {
    return '分类策略直选';
  }
  const selectedDungeonCount = countSelectedDungeons(selectedMaps);
  const selectedBossCount = selectedBosses.size;
  if (selectedDungeonCount > 0 && selectedBossCount > 0) {
    return `已选范围 · 分类策略直选（已选 ${selectedDungeonCount} 个副本、${selectedBossCount} 个 Boss）`;
  }
  if (selectedDungeonCount > 0) {
    return `已选范围 · 分类策略直选（已选 ${selectedDungeonCount} 个副本）`;
  }
  if (selectedBossCount > 0) {
    return `已选范围 · 分类策略直选（已选 ${selectedBossCount} 个 Boss）`;
  }
  if (selectedMaps.has(CUSTOM_SCOPE_ID)) {
    return '已选范围 · 分类策略直选（已选用户自定义）';
  }
  return '分类策略直选';
}

export type UseScopedWorkbenchOptions = {
  activeSnapshot: CatalogSnapshot;
  catalogIndexed: boolean;
  client: GameClient;
  workspace: Workspace;
  scopeQuery: string;
  expandedCategory: ItemCategory | null;
  drawerQuery: string;
  drawerStateView: DrawerStateView;
  drawerPage: number;
  drawerSort: DrawerSort;
};

export function useScopedWorkbench({
  activeSnapshot,
  catalogIndexed,
  client,
  workspace,
  scopeQuery,
  expandedCategory,
  drawerQuery,
  drawerStateView,
  drawerPage,
  drawerSort,
}: UseScopedWorkbenchOptions) {
  const [focusedScope, setFocusedScope] = useState<FocusedScope>({ type: 'all' });

  const resetFocusedScope = useCallback(() => {
    setFocusedScope({ type: 'all' });
  }, []);

  const activeCatalogItems = useMemo(
    () => (catalogIndexed ? buildCatalogItems(activeSnapshot) : []),
    [activeSnapshot, catalogIndexed],
  );

  const stateMap = useMemo(() => stateMapFromWorkspace(workspace), [workspace]);
  const customOverrides = useMemo(() => new Set(workspace.customOverrides), [workspace.customOverrides]);
  const catalogIdSet = useMemo(() => new Set(activeCatalogItems.map((item) => item.id)), [activeCatalogItems]);
  const protectedSeedSet = useMemo(() => new Set(DEFAULT_PROTECTED_ITEMS.map(normalizeItemName)), []);

  const allItems = useMemo<ViewItem[]>(
    () => buildAllViewItems(activeCatalogItems, workspace.customItems, customOverrides, protectedSeedSet, stateMap),
    [activeCatalogItems, workspace.customItems, customOverrides, protectedSeedSet, stateMap],
  );

  const selectedMaps = useMemo(() => new Set(workspace.selectedMapIds), [workspace.selectedMapIds]);
  const selectedBosses = useMemo(() => new Set(workspace.selectedBossKeys), [workspace.selectedBossKeys]);
  const selectedDungeonCount = useMemo(() => countSelectedDungeons(selectedMaps), [selectedMaps]);
  const hasScope = selectedMaps.size > 0 || selectedBosses.size > 0;
  const hasDungeonScope = selectedDungeonCount > 0 || selectedBosses.size > 0;
  const hasScopeInView = focusedScope.type !== 'all' || hasDungeonScope;

  const levelGroups = useMemo<ScopeLevelGroup[]>(() => {
    const query = scopeQuery.trim();
    return groupMapsByLevel(activeSnapshot.maps, client)
      .map((levelGroup) => {
        const levelMatches = !query
          || levelGroup.label.includes(query)
          || levelGroup.name.includes(query)
          || levelGroup.expansions.some((expansion) => expansion.includes(query));
        const difficultyGroups = groupMapsByDifficulty(levelGroup.maps)
          .map((difficultyGroup) => {
            const difficultyMatches = !query
              || levelMatches
              || difficultyGroup.label.includes(query)
              || difficultyGroup.name.includes(query)
              || difficultyGroup.difficulties.some((difficulty) => difficulty.includes(query));
            const maps = difficultyGroup.maps.filter((map) => difficultyMatches
              || map.name.includes(query)
              || map.difficulty.includes(query)
              || map.bossNames.some((boss) => boss.includes(query)));
            return { ...difficultyGroup, maps };
          })
          .filter((difficultyGroup) => difficultyGroup.maps.length > 0);
        return { ...levelGroup, maps: difficultyGroups.flatMap((group) => group.maps), difficultyGroups, levelMatches };
      })
      .filter((group) => {
        if (!query) return true;
        return group.maps.length > 0 || group.levelMatches;
      });
  }, [activeSnapshot.maps, client, scopeQuery]);

  const customCount = useMemo(
    () => allItems.filter((item) => isCustomOrHistoricalItem(item)).length,
    [allItems],
  );

  const currentSeasonProtection = useMemo(
    () => buildCurrentSeasonProtection(activeSnapshot.maps, activeCatalogItems, client, selectedMaps, selectedBosses),
    [activeSnapshot.maps, activeCatalogItems, client, selectedMaps, selectedBosses],
  );

  const focusedMapSet = useMemo(() => createFocusedMapSet(focusedScope), [focusedScope]);

  const exportScopeContext = useMemo<ExportScopeContext>(
    () => ({ hasScope, selectedMaps, selectedBosses, currentSeasonProtection }),
    [hasScope, selectedMaps, selectedBosses, currentSeasonProtection],
  );

  const scopedItems = useMemo(
    () => deriveScopedItems(allItems, focusedScope, focusedMapSet, exportScopeContext),
    [allItems, focusedScope, focusedMapSet, exportScopeContext],
  );

  const availableCategories = useMemo(
    () => deriveAvailableCategories(scopedItems),
    [scopedItems],
  );

  const scopeStats = useMemo(
    () => deriveScopeStats(scopedItems, stateMap),
    [scopedItems, stateMap],
  );

  const categoryWorkbenchSummaries = useMemo(
    () => deriveCategoryWorkbenchSummaries(scopedItems, availableCategories, stateMap),
    [scopedItems, availableCategories, stateMap],
  );

  const hasZeroPriceCatalogItems = useMemo(
    () => activeCatalogItems.some((item) => item.hasZeroPriceVariant),
    [activeCatalogItems],
  );

  const zeroPriceActiveCount = useMemo(
    () => deriveZeroPriceActiveCount(scopedItems, stateMap, customOverrides, hasZeroPriceCatalogItems),
    [scopedItems, stateMap, customOverrides, hasZeroPriceCatalogItems],
  );

  const drawerItems = useMemo(
    () => deriveDrawerItems(scopedItems, stateMap, { expandedCategory, drawerQuery, drawerStateView, drawerSort }),
    [scopedItems, stateMap, expandedCategory, drawerQuery, drawerStateView, drawerSort],
  );

  const drawerTotalPages = Math.max(1, Math.ceil(drawerItems.length / DRAWER_PAGE_SIZE));
  const currentDrawerPage = Math.min(drawerPage, drawerTotalPages);
  const visibleDrawerItems = useMemo(
    () => drawerItems.slice((currentDrawerPage - 1) * DRAWER_PAGE_SIZE, currentDrawerPage * DRAWER_PAGE_SIZE),
    [drawerItems, currentDrawerPage],
  );

  const currentScopeLabel = useMemo(
    () => formatCurrentScopeLabel(focusedScope, selectedMaps, selectedBosses),
    [focusedScope, selectedMaps, selectedBosses],
  );

  const workbenchHeadingTitle = useMemo(
    () => formatWorkbenchHeading(focusedScope, currentScopeLabel, selectedMaps, selectedBosses),
    [focusedScope, currentScopeLabel, selectedMaps, selectedBosses],
  );

  const isCurrentScopeChecked = useMemo(() => {
    if (focusedScope.type === 'all') return true;
    if (focusedScope.type === 'custom') return selectedMaps.has(CUSTOM_SCOPE_ID);
    if (focusedScope.type === 'level' || focusedScope.type === 'difficulty') {
      return focusedScope.mapIds.length > 0 && focusedScope.mapIds.every((id) => selectedMaps.has(id));
    }
    if (focusedScope.type === 'map') return selectedMaps.has(focusedScope.mapId);
    if (focusedScope.type === 'boss') {
      return selectedBosses.has(sourceKey(focusedScope.mapId, focusedScope.bossName))
        || selectedMaps.has(focusedScope.mapId);
    }
    return false;
  }, [focusedScope, selectedMaps, selectedBosses]);

  const matchesExportScope = useCallback(
    (item: ViewItem) => sourceMatchesExportScope(item, exportScopeContext),
    [exportScopeContext],
  );

  const matchesRawSelectedMaps = useCallback(
    (item: ViewItem) => sourceMatchesRawSelectedMaps(item, selectedMaps, selectedBosses),
    [selectedMaps, selectedBosses],
  );

  return {
    focusedScope,
    setFocusedScope,
    resetFocusedScope,
    activeCatalogItems,
    stateMap,
    customOverrides,
    catalogIdSet,
    allItems,
    selectedMaps,
    selectedBosses,
    selectedDungeonCount,
    hasScope,
    hasDungeonScope,
    hasScopeInView,
    levelGroups,
    customCount,
    currentSeasonProtection,
    scopedItems,
    availableCategories,
    scopeStats,
    categoryWorkbenchSummaries,
    hasZeroPriceCatalogItems,
    zeroPriceActiveCount,
    drawerItems,
    drawerTotalPages,
    currentDrawerPage,
    visibleDrawerItems,
    currentScopeLabel,
    workbenchHeadingTitle,
    isCurrentScopeChecked,
    matchesExportScope,
    matchesRawSelectedMaps,
  };
}
