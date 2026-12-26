import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getCurrentSeasonGroup,
  getLegacyMaps,
  isProtectedByUncheckedCurrentSeason,
} from '../catalog';
import { buildExportBatch } from '../config/exporter';
import { parseManagedConfig, previewImport, validateItemName } from '../config/importer';
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  CUSTOM_SCOPE_ID,
  THEME_STORAGE_KEY,
} from '../domain/constants';
import {
  applyChanges,
  cloneState,
  createCategoryActionRules,
  createEmptyBulkRules,
  normalizeItemName,
  previewBulkRules,
  removeCustomItemFromWorkspace,
  resolveExportState,
  setStateField,
  workspaceWithStateMap,
} from '../domain/state';
import type {
  BatchActionType,
  BulkRuleSet,
  CatalogMap,
  ItemCategory,
  ItemState,
  StateField,
  Workspace,
} from '../domain/types';
import type { WizardBuildResult } from '../domain/wizard';
import { assertGbkEncodable, decodeGbk } from '../encoding/gbk';
import {
  exportWorkspaceBackup,
  readWorkspaceBackupFile,
  resetWorkspace,
} from '../storage/workspace';
import { downloadText } from '../utils/download';
import { CategoryTable } from './CategoryTable';
import { ChangelogDialog } from './ChangelogDialog';
import { CustomItemsDialog, EmptyExportWarningDialog, ImportConfigDialog, WorkspaceDialog } from './Dialogs';
import { downloadBatchFile, shanghaiDateStamp, sourceKey } from './display';
import { nextDrawerSort, type DrawerSort, type DrawerSortKey } from './drawer-sort';
import { useCatalogSession } from './hooks/useCatalogSession';
import { useModalFocusTrap } from './hooks/useModalFocusTrap';
import { useScopedWorkbench } from './hooks/useScopedWorkbench';
import { ToastCard } from './primitives';
import { ScopeTree } from './ScopeTree';
import { SetupWizardDialog } from './SetupWizardDialog';
import { TopBar } from './TopBar';
import type {
  DialogName,
  DrawerStateView,
  ExportKind,
  ImportDraft,
  ItemDisposition,
  ThemeMode,
  Toast,
  ViewItem,
} from './types';

// 兼容历史导入路径：sourceKey 此前直接从本模块导出
export { sourceKey } from './display';

function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as ThemeMode | null;
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function LootForgeApp() {
  const [scopeQuery, setScopeQuery] = useState('');
  const [dialog, setDialog] = useState<DialogName>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [importDraft, setImportDraft] = useState<ImportDraft | null>(null);
  const [customInput, setCustomInput] = useState('');
  const [undoWorkspace, setUndoWorkspace] = useState<Workspace | null>(null);
  const [expandedCategory, setExpandedCategory] = useState<ItemCategory | null>(null);
  const [drawerQuery, setDrawerQuery] = useState('');
  const [drawerStateView, setDrawerStateView] = useState<DrawerStateView>('all');
  const [drawerPage, setDrawerPage] = useState(1);
  const [drawerSort, setDrawerSort] = useState<DrawerSort>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [pendingExportKind, setPendingExportKind] = useState<ExportKind>('combined');
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme);

  const exportMenuRef = useRef<HTMLDivElement>(null);
  const configInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const dataPackInputRef = useRef<HTMLInputElement>(null);
  const resetFocusedScopeRef = useRef<() => void>(() => undefined);

  const handleNotify = useCallback((nextToast: NonNullable<Toast>) => {
    setToast(nextToast);
  }, []);

  const handleCloseDialog = useCallback(() => {
    setDialog(null);
  }, []);

  const handleBeforeSwitchClient = useCallback(() => {
    setDialog((curr) => (curr === 'wizard' ? null : curr));
  }, []);

  const handleResetTransientState = useCallback(() => {
    setUndoWorkspace(null);
    setExpandedCategory(null);
    setDrawerQuery('');
    setDrawerPage(1);
    setImportDraft(null);
    resetFocusedScopeRef.current();
    setDialog((curr) => (curr === 'import' || curr === 'wizard' ? null : curr));
  }, []);

  const {
    client,
    activeSnapshot,
    embeddedSnapshot,
    workspace,
    setWorkspace,
    catalogIndexed,
    switchClient,
    importDataPackFile,
    checkCatalogUpdate,
    restoreEmbeddedCatalog,
  } = useCatalogSession({
    onNotify: handleNotify,
    onResetTransientState: handleResetTransientState,
    onCloseDialog: handleCloseDialog,
    onBeforeSwitchClient: handleBeforeSwitchClient,
  });

  const {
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
    hasScope,
    hasScopeInView,
    levelGroups,
    customCount,
    currentSeasonProtection,
    scopedItems,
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
  } = useScopedWorkbench({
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
  });

  useEffect(() => {
    resetFocusedScopeRef.current = resetFocusedScope;
  }, [resetFocusedScope]);

  useModalFocusTrap(dialog, handleCloseDialog);

  useEffect(() => {
    try {
      document.documentElement.setAttribute('data-theme', theme);
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.setAttribute('content', theme);
    } catch {
      // 忽略 DOM 属性同步异常
    }
  }, [theme]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [exportMenuOpen]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toggleTheme = () => {
    const nextTheme: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      document.documentElement.setAttribute('data-theme', nextTheme);
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.setAttribute('content', nextTheme);
    } catch {
      // 忽略存储异常
    }
  };

  const skipZeroPriceAutoSell = Boolean(workspace.ui?.skipZeroPriceAutoSell);

  const toggleSkipZeroPriceAutoSell = () => {
    const nextEnabled = !skipZeroPriceAutoSell;
    setWorkspace((current) => ({
      ...current,
      ui: {
        ...current.ui,
        skipZeroPriceAutoSell: nextEnabled,
      },
      updatedAt: new Date().toISOString(),
    }));
    setToast({
      tone: 'success',
      message: nextEnabled
        ? '已开启「避开 0 金/单刷装备」：导出时跳过含 0 金版装备的自动出售（因插件按名称匹配，同名组队版也会一并跳过）。'
        : '已关闭「避开 0 金/单刷装备」：含 0 金版装备将恢复按当前策略正常导出。',
    });
  };

  const handleDrawerSortChange = (key: DrawerSortKey) => {
    setDrawerSort((current) => nextDrawerSort(current, key));
    setDrawerPage(1);
  };

  const commitStateMap = (nextMap: Map<string, ItemState>, keepUndo = true) => {
    if (keepUndo) setUndoWorkspace(workspace);
    setWorkspace((current) => workspaceWithStateMap(current, nextMap));
  };

  const toggleItemState = (item: ViewItem, field: StateField) => {
    if (focusedScope.type !== 'custom' && (item.customOverride || customOverrides.has(item.id))) {
      setToast({
        tone: 'warning',
        message: `“${item.name}”已在【用户自定义】中维护（享有最高优先级），副本内设置不生效。如需修改请前往【用户自定义】。`,
      });
      return;
    }
    const next = new Map(stateMap);
    const before = cloneState(next.get(item.id));
    next.set(item.id, setStateField(before, field, !before[field]));
    commitStateMap(next);
  };

  const setItemDisposition = (item: ViewItem, disposition: ItemDisposition) => {
    if (focusedScope.type !== 'custom' && (item.customOverride || customOverrides.has(item.id))) {
      setToast({
        tone: 'warning',
        message: `“${item.name}”已在【用户自定义】中维护（享有最高优先级），副本内设置不生效。如需修改请前往【用户自定义】。`,
      });
      return;
    }
    const next = new Map(stateMap);
    let nextState = cloneState(next.get(item.id));
    if (disposition === 'autoSell') {
      nextState = setStateField(nextState, 'protect', false);
      nextState = setStateField(nextState, 'autoSell', true);
    } else if (disposition === 'protect') {
      nextState = setStateField(nextState, 'autoSell', false);
      nextState = setStateField(nextState, 'protect', true);
    } else {
      nextState = setStateField(nextState, 'autoSell', false);
      nextState = setStateField(nextState, 'protect', false);
    }
    next.set(item.id, nextState);
    commitStateMap(next);
  };

  const toggleMap = (mapId: number) => {
    setWorkspace((current) => {
      const selected = new Set(current.selectedMapIds);
      if (selected.has(mapId)) selected.delete(mapId); else selected.add(mapId);
      return {
        ...current,
        selectedMapIds: [...selected],
        selectedBossKeys: current.selectedBossKeys.filter((key) => !key.startsWith(`${mapId}:`)),
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const toggleBoss = (mapId: number, bossName: string, mapBossNames?: string[]) => {
    const key = sourceKey(mapId, bossName);
    setWorkspace((current) => {
      const isMapSelected = current.selectedMapIds.includes(mapId);
      const bosses = new Set(current.selectedBossKeys);

      if (isMapSelected) {
        const nextMaps = current.selectedMapIds.filter((id) => id !== mapId);
        const mapBosses = mapBossNames ?? activeSnapshot.maps.find((m) => m.mapId === mapId)?.bossNames ?? [];
        for (const b of mapBosses) {
          if (b !== bossName) {
            bosses.add(sourceKey(mapId, b));
          }
        }
        bosses.delete(key);
        return {
          ...current,
          selectedMapIds: nextMaps,
          selectedBossKeys: [...bosses],
          updatedAt: new Date().toISOString(),
        };
      }

      if (bosses.has(key)) {
        bosses.delete(key);
      } else {
        bosses.add(key);
      }
      return {
        ...current,
        selectedBossKeys: [...bosses],
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const toggleMapGroup = (maps: CatalogMap[]) => {
    setWorkspace((current) => {
      const selected = new Set(current.selectedMapIds);
      const bosses = new Set(current.selectedBossKeys);
      const allSelected = maps.length > 0 && maps.every((map) => selected.has(map.mapId)
        || (map.bossNames.length > 0 && map.bossNames.every((boss) => bosses.has(sourceKey(map.mapId, boss)))));
      for (const map of maps) {
        if (allSelected) selected.delete(map.mapId);
        else selected.add(map.mapId);
      }
      const mapIds = new Set(maps.map((map) => map.mapId));
      return {
        ...current,
        selectedMapIds: [...selected],
        selectedBossKeys: [...bosses].filter((key) => !mapIds.has(Number(key.split(':')[0]))),
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const checkCurrentFocusedScope = () => {
    if (focusedScope.type === 'all') return;
    if (focusedScope.type === 'custom') {
      if (!selectedMaps.has(CUSTOM_SCOPE_ID)) toggleMap(CUSTOM_SCOPE_ID);
      setToast({ tone: 'success', message: '已勾选【用户自定义】用于导出' });
      return;
    }
    if (focusedScope.type === 'level' || focusedScope.type === 'difficulty') {
      setWorkspace((current) => {
        const nextMaps = new Set(current.selectedMapIds);
        for (const id of focusedScope.mapIds) nextMaps.add(id);
        return { ...current, selectedMapIds: [...nextMaps], updatedAt: new Date().toISOString() };
      });
      setToast({ tone: 'success', message: `已勾选【${focusedScope.type === 'level' ? focusedScope.name : focusedScope.label}】全部副本用于导出` });
      return;
    }
    if (focusedScope.type === 'map') {
      if (!selectedMaps.has(focusedScope.mapId)) toggleMap(focusedScope.mapId);
      setToast({ tone: 'success', message: `已勾选【${focusedScope.name}】用于导出` });
      return;
    }
    if (focusedScope.type === 'boss') {
      if (!selectedBosses.has(sourceKey(focusedScope.mapId, focusedScope.bossName)) && !selectedMaps.has(focusedScope.mapId)) {
        toggleBoss(focusedScope.mapId, focusedScope.bossName);
      }
      setToast({ tone: 'success', message: `已勾选【${focusedScope.bossName}】用于导出` });
    }
  };

  const uncheckCurrentFocusedScope = () => {
    if (focusedScope.type === 'all') return;
    if (focusedScope.type === 'custom') {
      if (selectedMaps.has(CUSTOM_SCOPE_ID)) toggleMap(CUSTOM_SCOPE_ID);
      setToast({ tone: 'success', message: '已取消勾选【用户自定义】' });
      return;
    }
    if (focusedScope.type === 'level' || focusedScope.type === 'difficulty') {
      setWorkspace((current) => {
        const nextMaps = new Set(current.selectedMapIds);
        for (const id of focusedScope.mapIds) nextMaps.delete(id);
        const mapIds = new Set(focusedScope.mapIds);
        return {
          ...current,
          selectedMapIds: [...nextMaps],
          selectedBossKeys: current.selectedBossKeys.filter((key) => !mapIds.has(Number(key.split(':')[0]))),
          updatedAt: new Date().toISOString(),
        };
      });
      setToast({ tone: 'success', message: `已取消勾选【${focusedScope.type === 'level' ? focusedScope.name : focusedScope.label}】` });
      return;
    }
    if (focusedScope.type === 'map') {
      if (selectedMaps.has(focusedScope.mapId)) toggleMap(focusedScope.mapId);
      setToast({ tone: 'success', message: `已取消勾选【${focusedScope.name}】` });
      return;
    }
    if (focusedScope.type === 'boss') {
      toggleBoss(focusedScope.mapId, focusedScope.bossName);
      setToast({ tone: 'success', message: `已取消勾选【${focusedScope.bossName}】` });
    }
  };

  const handleSelectAllOldMaps = () => {
    const lowerLevelMaps = getLegacyMaps(activeSnapshot.maps, client);
    setWorkspace((current) => ({
      ...current,
      selectedMapIds: [
        ...(current.selectedMapIds.includes(CUSTOM_SCOPE_ID) ? [CUSTOM_SCOPE_ID] : []),
        ...lowerLevelMaps.map((map) => map.mapId),
      ],
      selectedBossKeys: [],
      updatedAt: new Date().toISOString(),
    }));
    setToast({ tone: 'success', message: `已勾选前尘老本用于导出（共 ${lowerLevelMaps.length} 个副本，自动避让当前赛季同名与高品级掉落）` });
  };

  const handleFocusCurrentSeason = () => {
    const currentSeason = getCurrentSeasonGroup(activeSnapshot.maps, client);
    if (currentSeason) {
      setScopeQuery('');
      setFocusedScope({
        type: 'level',
        id: currentSeason.id,
        name: currentSeason.name,
        era: currentSeason.era,
        eraName: currentSeason.eraName,
        level: currentSeason.level,
        mapIds: currentSeason.maps.map((m) => m.mapId),
      });
      setToast({ tone: 'success', message: `已聚焦查看【${currentSeason.label}】副本策略` });
    }
  };

  const applyCategoryDirectAction = (category: ItemCategory, action: BatchActionType) => {
    const scopedCategoryOfficial = scopedItems.filter((item) => (
      item.category === category
      && !item.customOverride
      && !item.historical
    ));
    const rules = createCategoryActionRules(category, action);
    const preview = previewBulkRules(scopedCategoryOfficial, stateMap, customOverrides, rules);
    if (preview.changes.length === 0) {
      setToast({ tone: 'warning', message: `【${CATEGORY_LABELS[category]}】已处于目标策略状态，无需更改。` });
      return;
    }
    const actionLabel: Record<BatchActionType, string> = {
      autoSell: '设为自动出售',
      protect: '设为保护不出售',
      none: '清除出售策略',
      skipLoot: '设为跳过拾取',
      unskipLoot: '恢复正常拾取',
      clearAll: '清除全部策略',
    };
    commitStateMap(applyChanges(stateMap, preview.changes));
    setToast({ tone: 'success', message: `已将【${CATEGORY_LABELS[category]}】(${preview.changes.length}项) ${actionLabel[action]}，可随时撤销。` });
  };

  const handleWizardComplete = (result: WizardBuildResult, autoExport: boolean) => {
    setUndoWorkspace(workspace);
    setWorkspace(result.workspace);
    resetFocusedScope();
    setExpandedCategory(null);
    setDialog(null);

    if (autoExport) {
      try {
        const batch = buildExportBatch(result.exportNamedStates);
        downloadBatchFile(batch.combined);
        const skipNotes: string[] = [];
        if (result.summary.protectedCurrentSeasonCount > 0) {
          skipNotes.push(`${result.summary.protectedCurrentSeasonCount} 项当赛季掉落`);
        }
        if (result.summary.zeroPriceSkippedCount > 0) {
          skipNotes.push(`${result.summary.zeroPriceSkippedCount} 项 0 金/单刷装备出售`);
        }
        setToast({
          tone: 'success',
          message: skipNotes.length > 0
            ? `向导配置已应用并导出：${batch.fingerprint}（已自动避让 ${skipNotes.join('、')}）`
            : `向导配置已应用并导出：${batch.fingerprint}`,
        });
      } catch (error) {
        setToast({
          tone: 'error',
          message: `配置已应用，但导出失败：${error instanceof Error ? error.message : String(error)}`,
        });
      }
      return;
    }

    setToast({
      tone: 'success',
      message: `已按向导生成配置（${result.summary.selectedMapCount} 个副本 · 出售 ${result.summary.autoSellCount} · 保护 ${result.summary.protectCount} · 跳过 ${result.summary.skipLootCount}），可继续微调或随时撤销。`,
    });
  };

  const applyScopePreset = (kind: 'farming' | 'clear') => {
    if (!hasScopeInView) {
      setToast({ tone: 'warning', message: '请先在左侧选择要配置的副本或版本范围。' });
      return;
    }
    const isFocusedInsideCurrentSeason = (
      (focusedScope.type === 'level' && focusedScope.id === currentSeasonProtection.currentSeasonId)
      || (focusedScope.type === 'difficulty' && focusedScope.mapIds.some((id) => currentSeasonProtection.currentSeasonMapIds.has(id)))
      || ((focusedScope.type === 'map' || focusedScope.type === 'boss') && currentSeasonProtection.currentSeasonMapIds.has(focusedScope.mapId))
    );

    const scopedAllOfficial = scopedItems.filter((item) => (
      !item.customOverride
      && !item.historical
      && (kind !== 'farming' || isFocusedInsideCurrentSeason || !isProtectedByUncheckedCurrentSeason(item, currentSeasonProtection))
    ));

    let rules: BulkRuleSet;
    let desc = '';
    if (kind === 'farming') {
      rules = createEmptyBulkRules();
      rules.equipment.autoSell = 'enable';
      rules.equipment.protect = 'disable';
      rules.equipmentExchange.skipLoot = 'enable';
      rules.specialWeapon.protect = 'enable';
      rules.specialWeapon.autoSell = 'disable';
      rules.specialDrop.protect = 'enable';
      rules.specialDrop.autoSell = 'disable';
      rules.pet.protect = 'enable';
      rules.pet.autoSell = 'disable';
      rules.bigIron.protect = 'enable';
      rules.bigIron.autoSell = 'disable';
      rules.furniture.protect = 'enable';
      rules.furniture.autoSell = 'disable';
      desc = '推荐预设';
    } else {
      rules = createEmptyBulkRules();
      for (const cat of CATEGORY_ORDER) {
        rules[cat].autoSell = 'disable';
        rules[cat].protect = 'disable';
        rules[cat].skipLoot = 'disable';
      }
      desc = '清空当前范围策略';
    }
    const preview = previewBulkRules(scopedAllOfficial, stateMap, customOverrides, rules);
    if (preview.changes.length === 0) {
      setToast({ tone: 'warning', message: `当前范围已符合【${desc}】，无变更项。` });
      return;
    }
    commitStateMap(applyChanges(stateMap, preview.changes));
    setToast({ tone: 'success', message: `已在当前范围应用【${desc}】(${preview.changes.length}项变更)，可随时撤销。` });
  };

  const addCustomItems = () => {
    try {
      const lines = customInput.replace(/\r/gu, '').split('\n').filter((line) => line.length > 0);
      if (lines.length === 0) throw new Error('请至少输入一个物品名称。');
      if (lines.length > 1000) throw new Error('单次最多添加 1000 个自定义物品。');
      const ids = new Set(workspace.customItems.map((item) => item.id));
      const nextItems = [...workspace.customItems];
      const overrides = new Set(workspace.customOverrides);
      const now = new Date().toISOString();
      for (const name of lines) {
        if (!name.trim()) throw new Error('物品名称不能只包含空格。');
        validateItemName(name);
        assertGbkEncodable(name);
        const id = normalizeItemName(name);
        if (!ids.has(id)) {
          nextItems.push({ id, name, createdAt: now });
          ids.add(id);
        }
        overrides.add(id);
      }
      setWorkspace((current) => ({ ...current, customItems: nextItems, customOverrides: [...overrides], updatedAt: now }));
      setCustomInput('');
      setDialog(null);
      setToast({ tone: 'success', message: `已添加 ${lines.length} 个自定义物品；批量规则不会影响它们。` });
    } catch (error) {
      setToast({ tone: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  };

  const removeCustomOverride = (id: string) => {
    setUndoWorkspace(workspace);
    setWorkspace((current) => removeCustomItemFromWorkspace(current, id));
  };

  const removeHistoricalState = (id: string) => {
    const nextMap = new Map(stateMap);
    nextMap.delete(id);
    commitStateMap(nextMap);
  };

  const createExportPayload = () => {
    const itemById = new Map(allItems.map((item) => [item.id, item]));
    const exportItems = allItems.filter(matchesExportScope);
    const targetIdSet = new Set(exportItems.map((item) => item.id));
    let protectedSkippedCount = 0;
    let zeroPriceSkippedCount = 0;

    if (hasScope) {
      for (const item of allItems) {
        if (targetIdSet.has(item.id)) continue;
        const isCustomItem = Boolean(item.isCustom || item.customOverride || item.historical);
        if (isCustomItem && selectedMaps.has(CUSTOM_SCOPE_ID)) continue;
        if (!matchesRawSelectedMaps(item)) continue;
        const state = stateMap.get(item.id);
        if (!state || (!state.skipLoot && !state.autoSell && !state.protect)) continue;
        if (isProtectedByUncheckedCurrentSeason(item, currentSeasonProtection)) {
          protectedSkippedCount += 1;
        }
      }
    }

    const namedStates: Array<{ name: string; state: ItemState }> = [];
    for (const [id, state] of stateMap.entries()) {
      if (!targetIdSet.has(id)) continue;
      if (!state.skipLoot && !state.autoSell && !state.protect) continue;
      const item = itemById.get(id);
      const isCustomPriority = Boolean(item?.isCustom || item?.customOverride || customOverrides.has(id) || item?.historical);
      const resolved = resolveExportState(
        item ?? { category: 'unknown' },
        state,
        skipZeroPriceAutoSell,
        isCustomPriority,
      );
      if (resolved.skippedZeroPriceAutoSell) {
        zeroPriceSkippedCount += 1;
      }
      if (resolved.state.skipLoot || resolved.state.autoSell || resolved.state.protect) {
        namedStates.push({ name: item?.name ?? id, state: resolved.state });
      }
    }

    return { namedStates, protectedSkippedCount, zeroPriceSkippedCount };
  };

  const executeExport = (kind: ExportKind = 'combined', force = false) => {
    try {
      if (!catalogIndexed) throw new Error('数据目录仍在建立索引，请稍候再导出。');
      const hasExportSelection = selectedMaps.size > 0 || selectedBosses.size > 0;
      if (!hasExportSelection && !force) {
        setPendingExportKind(kind);
        setDialog('emptyExportWarning');
        return;
      }
      const { namedStates, protectedSkippedCount, zeroPriceSkippedCount } = createExportPayload();
      const batch = buildExportBatch(namedStates);
      if (kind === 'combined') {
        downloadBatchFile(batch.combined);
      } else if (kind === 'pickup') {
        downloadBatchFile(batch.pickup);
      } else if (kind === 'sell') {
        downloadBatchFile(batch.sell);
      }
      const skipNotes: string[] = [];
      if (protectedSkippedCount > 0) skipNotes.push(`${protectedSkippedCount} 项未勾选当前赛季掉落`);
      if (zeroPriceSkippedCount > 0) skipNotes.push(`${zeroPriceSkippedCount} 项 0 金/单刷装备出售`);
      setToast({
        tone: 'success',
        message: skipNotes.length > 0
          ? `配置已生成：${batch.fingerprint}（已自动避让 ${skipNotes.join('、')}）`
          : `配置已生成：${batch.fingerprint}`,
      });
    } catch (error) {
      setToast({ tone: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  };

  const exportFiles = (kind: ExportKind = 'combined') => {
    executeExport(kind, false);
  };

  const exportFromMenu = (kind: ExportKind) => {
    exportFiles(kind);
    setExportMenuOpen(false);
  };

  const handleConfigFile = async (file: File) => {
    try {
      if (!file.name.endsWith('.us.jx3dat')) throw new Error('配置文件后缀必须是 .us.jx3dat。');
      if (file.size > 5 * 1024 * 1024) throw new Error('配置文件超过 5 MiB 限制。');
      const source = decodeGbk(new Uint8Array(await file.arrayBuffer()));
      const parsed = parseManagedConfig(source);
      const mode: ImportDraft['mode'] = 'merge';
      const preview = previewImport(parsed, mode, stateMap, activeCatalogItems);
      setImportDraft({ filename: file.name, parsed, mode, preview });
      setDialog('import');
    } catch (error) {
      setToast({ tone: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (configInputRef.current) configInputRef.current.value = '';
    }
  };

  const changeImportMode = (mode: ImportDraft['mode']) => {
    if (!importDraft) return;
    setImportDraft({ ...importDraft, mode, preview: previewImport(importDraft.parsed, mode, stateMap, activeCatalogItems) });
  };

  const applyImport = () => {
    if (!importDraft) return;
    const now = new Date().toISOString();
    const unknownIds = new Set(importDraft.preview.unknownNames.map(normalizeItemName));
    const customItems = [...workspace.customItems];
    const existingCustom = new Set(customItems.map((item) => item.id));
    for (const name of importDraft.preview.unknownNames) {
      const id = normalizeItemName(name);
      if (!existingCustom.has(id)) customItems.push({ id, name, createdAt: now });
    }
    const nextMap = applyChanges(stateMap, importDraft.preview.changes);
    setUndoWorkspace(workspace);
    setWorkspace((current) => ({
      ...workspaceWithStateMap(current, nextMap),
      customItems,
      customOverrides: [...new Set([...current.customOverrides, ...unknownIds])],
      updatedAt: now,
    }));
    setDialog(null);
    setToast({ tone: 'success', message: `已从 ${importDraft.filename} 导入 ${importDraft.preview.changes.length} 项变更。` });
  };

  const importBackupFile = async (file: File) => {
    try {
      const restored = await readWorkspaceBackupFile(file, activeSnapshot.catalogVersion);
      setUndoWorkspace(workspace);
      setWorkspace(restored);
      setDialog(null);
      setToast({ tone: 'success', message: '工作区备份已恢复。' });
    } catch (error) {
      setToast({ tone: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  const handleDataPackFile = async (file: File) => {
    try {
      await importDataPackFile(file);
    } finally {
      if (dataPackInputRef.current) dataPackInputRef.current.value = '';
    }
  };

  const doResetWorkspace = () => {
    if (!window.confirm('确定重置整个工作区吗？物品状态、自定义物品和筛选偏好都会清除。')) return;
    setUndoWorkspace(workspace);
    setWorkspace(resetWorkspace(activeSnapshot.catalogVersion, client));
    setDialog(null);
    setToast({ tone: 'warning', message: '工作区已恢复首次启动状态。' });
  };

  return (
    <main className="app-shell">
      <input ref={configInputRef} hidden type="file" accept=".us.jx3dat" onChange={(event) => event.target.files?.[0] && void handleConfigFile(event.target.files[0])} />
      <input ref={backupInputRef} hidden type="file" accept="application/json,.json" onChange={(event) => event.target.files?.[0] && void importBackupFile(event.target.files[0])} />
      <input ref={dataPackInputRef} hidden type="file" accept="application/json,.json" onChange={(event) => event.target.files?.[0] && void handleDataPackFile(event.target.files[0])} />

      <TopBar
        client={client}
        activeSnapshot={activeSnapshot}
        catalogIndexed={catalogIndexed}
        theme={theme}
        undoAvailable={Boolean(undoWorkspace)}
        hasScope={hasScope}
        currentScopeLabel={currentScopeLabel}
        exportMenuOpen={exportMenuOpen}
        exportMenuRef={exportMenuRef}
        onSwitchClient={(target) => void switchClient(target)}
        onUndo={() => {
          if (!undoWorkspace) return;
          setWorkspace(undoWorkspace);
          setUndoWorkspace(null);
          setToast({ tone: 'success', message: '已撤销最近一次变更。' });
        }}
        onToggleTheme={toggleTheme}
        onOpenDialog={setDialog}
        onImportConfig={() => configInputRef.current?.click()}
        onExport={exportFromMenu}
        onToggleExportMenu={() => setExportMenuOpen((open) => !open)}
      />

      <div className="workspace">
        <aside className="sidebar glass-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">DROP SCOPE</span><h2>选择副本范围</h2></div>
            <button
              type="button"
              className="button ghost compact wizard-trigger-btn"
              disabled={!catalogIndexed}
              title="回答 5 步问题，一键生成适合当前版本的掉落与出售配置"
              onClick={() => setDialog('wizard')}
            >
              🪄 配置向导
            </button>
          </div>
          <label className="search-box"><span aria-hidden="true">⌕</span><input value={scopeQuery} onChange={(event) => setScopeQuery(event.target.value)} placeholder="搜索版本、副本或 Boss" /></label>
          <div className="scope-actions">
            <button
              type="button"
              title="一键勾选历史前尘老副本用于导出（自动排除当前最新活跃赛季）"
              onClick={handleSelectAllOldMaps}
            >
              全选老本
            </button>
            <button
              type="button"
              title="全选所有赛季与年代副本用于导出"
              onClick={() => {
                setWorkspace((current) => ({
                  ...current,
                  selectedMapIds: [
                    CUSTOM_SCOPE_ID,
                    ...activeSnapshot.maps.map((map) => map.mapId),
                  ],
                  selectedBossKeys: [],
                  updatedAt: new Date().toISOString(),
                }));
                setToast({ tone: 'success', message: `已勾选全部副本用于导出（共 ${activeSnapshot.maps.length} 个副本）` });
              }}
            >
              全选所有
            </button>
            <button
              type="button"
              title="清除左侧所有副本和 Boss 的勾选标记，保留用户自定义勾选，主区显示完整目录"
              aria-label="清除范围并查看全部副本"
              onClick={() => {
                setWorkspace((current) => ({
                  ...current,
                  selectedMapIds: current.selectedMapIds.includes(CUSTOM_SCOPE_ID) ? [CUSTOM_SCOPE_ID] : [],
                  selectedBossKeys: [],
                  updatedAt: new Date().toISOString(),
                }));
                resetFocusedScope();
              }}
            >
              清除范围
            </button>
          </div>
          <div className="scope-rule-hint" role="note">
            <span className="hint-badge">💡 导出规则</span>
            <span>仅<strong>勾选（✓）</strong>的副本与物品会写入配置文件；未勾选当前赛季时，自动避让武林通鉴等跨本同名与当赛季高品级掉落。</span>
          </div>
          <ScopeTree
            levelGroups={levelGroups}
            client={client}
            searchActive={Boolean(scopeQuery.trim())}
            selectedMaps={selectedMaps}
            selectedBosses={selectedBosses}
            focusedScope={focusedScope}
            customCount={customCount}
            setFocusedScope={setFocusedScope}
            onToggleMap={toggleMap}
            onToggleBoss={toggleBoss}
            onToggleMapGroup={toggleMapGroup}
          />
        </aside>

        <section className="main-column">
          <div className="summary-grid">
            <article className="summary-card glass-panel gold">
              <span>当前匹配物品</span>
              <strong>{scopedItems.length.toLocaleString('zh-CN')}</strong>
              <small>{hasScopeInView ? `${scopeStats.sourceLinks.toLocaleString('zh-CN')} 处掉落来源 · ${scopeStats.repeatedNames.toLocaleString('zh-CN')} 个同名物品` : '请在左侧选择年代或副本以开始配置'}</small>
            </article>
            <article className="summary-card glass-panel blue">
              <span>跳过拾取</span>
              <strong>{scopeStats.skipLoot}</strong>
              <small>独立过滤 · 掉落不拾取</small>
            </article>
            <article className="summary-card glass-panel split-sell">
              <span>出售策略</span>
              <div className="split-numbers">
                <span className="sell-stat"><b className="status-dot red" /> 出售 <strong>{scopeStats.autoSell}</strong></span>
                <span className="protect-stat"><b className="status-dot green" /> 保护 <strong>{scopeStats.protect}</strong></span>
              </div>
              <small>互斥单选 · 游戏内自动处理</small>
            </article>
          </div>

          <section className="workbench-panel glass-panel">
            {focusedScope.type !== 'all' && (
              <div className="focus-scope-banner">
                <div className="focus-scope-info">
                  <span className="focus-badge">⚡ 当前聚焦编辑</span>
                  <strong>{currentScopeLabel}</strong>
                  <span className="focus-export-status">
                    {isCurrentScopeChecked ? (
                      <span className="export-status-tag checked">✓ 已勾选导出</span>
                    ) : (
                      <span className="export-status-tag unchecked">未勾选导出</span>
                    )}
                  </span>
                </div>
                <div className="focus-scope-actions">
                  {isCurrentScopeChecked ? (
                    <button type="button" className="button ghost compact uncheck-scope-btn" onClick={uncheckCurrentFocusedScope} title="将当前编辑的年代/副本/Boss从导出范围中取消勾选">
                      ✕ 取消勾选本项
                    </button>
                  ) : (
                    <button type="button" className="button ghost compact check-scope-btn" onClick={checkCurrentFocusedScope} title="将当前编辑的年代/副本/Boss加入到右侧导出范围中">
                      ✓ 勾选本项用于导出
                    </button>
                  )}
                  <button type="button" className="button ghost compact exit-focus-btn" onClick={resetFocusedScope} title="退出单选聚焦模式，查看所有勾选的副本">
                    ✕ 查看全部范围
                  </button>
                </div>
              </div>
            )}

            <div className="section-heading workbench-heading">
              <div className="workbench-heading-content">
                <span className="eyebrow">CATEGORY STRATEGY</span>
                <h2>{workbenchHeadingTitle}</h2>
                <p>
                  {focusedScope.type !== 'all' ? (
                    <>正在单独定制本范围策略，已配置规则全局自动保存；勾选左侧方框即可加入导出名单。</>
                  ) : hasScope ? (
                    <>为当前勾选的 <strong>{currentScopeLabel}</strong> 批量设置策略；<strong>导出文件以左侧勾选框标记的范围为准</strong>。</>
                  ) : (
                    <>请在左侧选择要配置的年代或副本，或使用下方快捷入口一键载入配置。</>
                  )}
                </p>
              </div>
              {hasScopeInView && (
                <div className="workbench-quick-presets">
                  {hasZeroPriceCatalogItems && (
                    <label
                      className={`zero-price-toggle ${skipZeroPriceAutoSell ? 'is-active' : ''}`}
                      title="开启后，导出时自动跳过含单刷 0 金版装备的自动出售，方便留待拆解五行石；因插件按名称匹配，同名组队版也会一并跳过；不影响【用户自定义】。"
                    >
                      <input
                        type="checkbox"
                        checked={skipZeroPriceAutoSell}
                        onChange={toggleSkipZeroPriceAutoSell}
                      />
                      <span>避开 0 金/单刷装备</span>
                      {skipZeroPriceAutoSell && zeroPriceActiveCount > 0 && (
                        <span className="zero-price-count" aria-label={`当前已避让 ${zeroPriceActiveCount} 项`}>
                          {zeroPriceActiveCount}
                        </span>
                      )}
                    </label>
                  )}
                  <button className="button primary compact" type="button" onClick={() => applyScopePreset('farming')} title="推荐预设：旧装备全卖 + 牌子跳过 + 珍稀保护（仅对当前范围生效，已配置策略全局持久保存）">
                    ⚡ 推荐预设
                  </button>
                  <button className="button ghost compact danger-btn" type="button" onClick={() => applyScopePreset('clear')} title="清除当前范围下所有物品的出售与拾取策略，恢复未处理状态">
                    🧹 清空当前范围策略
                  </button>
                </div>
              )}
            </div>

            {!hasScopeInView ? (
              <div className="empty-workbench-card">
                <div className="empty-card-header">
                  <span className="empty-card-icon">🧭</span>
                  <div className="empty-card-text">
                    <h3>尚未选择副本范围</h3>
                    <p>请在左侧点击或勾选要配置的年代与副本；您也可以通过快捷入口一键载入：</p>
                  </div>
                </div>
                <div className="empty-card-actions">
                  <button
                    type="button"
                    className="button primary empty-quick-btn"
                    disabled={!catalogIndexed}
                    onClick={() => setDialog('wizard')}
                    title="回答 5 步问题，一键生成适合当前版本的掉落与出售配置"
                  >
                    🪄 启动配置向导（推荐）
                  </button>
                  <button
                    type="button"
                    className="button ghost empty-quick-btn"
                    onClick={handleSelectAllOldMaps}
                    title="一键圈选所有历史前尘老秘境（涵盖炜历全系列，自动排除最新赛季秘境）"
                  >
                    🏰 一键全选前尘老本
                  </button>
                  <button
                    type="button"
                    className="button ghost empty-quick-btn"
                    onClick={handleFocusCurrentSeason}
                    title="聚焦配置当前最新赛季秘境"
                  >
                    🎯 聚焦当前赛季
                  </button>
                </div>
              </div>
            ) : (
              <CategoryTable
                summaries={categoryWorkbenchSummaries}
                expandedCategory={expandedCategory}
                onExpandCategory={(category) => {
                  setExpandedCategory((curr) => (curr === category ? null : category));
                  setDrawerQuery('');
                  setDrawerPage(1);
                }}
                onApplyAction={applyCategoryDirectAction}
                drawerQuery={drawerQuery}
                drawerStateView={drawerStateView}
                drawerItems={drawerItems}
                visibleDrawerItems={visibleDrawerItems}
                currentDrawerPage={currentDrawerPage}
                drawerTotalPages={drawerTotalPages}
                drawerSort={drawerSort}
                stateMap={stateMap}
                customOverrides={customOverrides}
                catalogIdSet={catalogIdSet}
                customScopeActive={focusedScope.type === 'custom'}
                onDrawerQueryChange={(query) => {
                  setDrawerQuery(query);
                  setDrawerPage(1);
                }}
                onDrawerStateViewChange={(view) => {
                  setDrawerStateView(view);
                  setDrawerPage(1);
                }}
                onCollapse={() => setExpandedCategory(null)}
                onPageChange={setDrawerPage}
                onDrawerSortChange={handleDrawerSortChange}
                onToggleItem={toggleItemState}
                onSetDisposition={setItemDisposition}
                onRemoveCustomOverride={removeCustomOverride}
                onRemoveHistoricalState={removeHistoricalState}
              />
            )}
          </section>
        </section>
      </div>

      {dialog && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDialog(null); }}>
        {dialog === 'wizard' && (
          <SetupWizardDialog
            client={client}
            snapshot={activeSnapshot}
            workspace={workspace}
            onClose={() => setDialog(null)}
            onComplete={handleWizardComplete}
          />
        )}

        {dialog === 'emptyExportWarning' && (
          <EmptyExportWarningDialog
            onClose={() => setDialog(null)}
            onConfirm={() => {
              setDialog(null);
              executeExport(pendingExportKind ?? 'combined', true);
            }}
          />
        )}

        {dialog === 'custom' && (
          <CustomItemsDialog
            onClose={() => setDialog(null)}
            customInput={customInput}
            onCustomInputChange={setCustomInput}
            onAdd={addCustomItems}
          />
        )}

        {dialog === 'workspace' && (
          <WorkspaceDialog
            onClose={() => setDialog(null)}
            onExportBackup={() => downloadText(`剑网3掉落工坊-设置备份_${shanghaiDateStamp()}.json`, exportWorkspaceBackup(workspace))}
            onImportBackup={() => backupInputRef.current?.click()}
            onCheckUpdate={() => void checkCatalogUpdate()}
            onImportDataPack={() => dataPackInputRef.current?.click()}
            showRestoreEmbedded={Boolean(embeddedSnapshot) && activeSnapshot.contentHash !== embeddedSnapshot?.contentHash}
            onRestoreEmbedded={() => void restoreEmbeddedCatalog()}
            onReset={doResetWorkspace}
          />
        )}

        {dialog === 'changelog' && (
          <ChangelogDialog onClose={() => setDialog(null)} />
        )}

        {dialog === 'import' && importDraft && (
          <ImportConfigDialog
            draft={importDraft}
            onClose={() => setDialog(null)}
            onChangeMode={changeImportMode}
            onApply={applyImport}
          />
        )}
      </div>}

      {toast && <ToastCard toast={toast} onClose={() => setToast(null)} />}
    </main>
  );
}
