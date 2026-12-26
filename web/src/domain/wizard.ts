import {
  buildCurrentSeasonProtection,
  classifyMapDifficulty,
  getCurrentSeasonEquipLevelThreshold,
  getCurrentSeasonGroup,
  getLegacyMaps,
  isProtectedByUncheckedCurrentSeason,
} from '../catalog/levels';
import {
  CATEGORY_ORDER,
  CUSTOM_SCOPE_ID,
  DEFAULT_PROTECTED_ITEMS,
  DEFAULT_SELL_ITEMS,
  type GameClient,
} from './constants';
import {
  assertValidState,
  cloneState,
  normalizeItemName,
  resolveExportState,
  stateMapFromWorkspace,
  workspaceWithStateMap,
} from './state';
import type {
  CatalogItem,
  CatalogMap,
  CatalogSnapshot,
  CustomItem,
  ItemCategory,
  ItemState,
  Workspace,
} from './types';

export type WizardDisposition = 'autoSell' | 'protect' | 'none';

export type WizardCategoryPolicy = {
  skipLoot: boolean;
  disposition: WizardDisposition;
};

export type WizardAnswers = {
  includeLegacyRaids: boolean;
  includeLegacyFiveMan: boolean;
  includeCurrentFiveMan: boolean;
  includeCurrent10N: boolean;
  selectedCurrent10NMapIds: number[];
  skipZeroPriceAutoSell: boolean;
  keepDefaultSellMisc: boolean;
  categoryPolicies: Record<ItemCategory, WizardCategoryPolicy>;
};

export type WizardScopeContext = {
  currentSeasonName: string;
  currentSeasonLabel: string;
  legacyRaidMaps: CatalogMap[];
  legacyFiveMaps: CatalogMap[];
  currentFiveMaps: CatalogMap[];
  current10NMaps: CatalogMap[];
  hasZeroPriceItems: boolean;
  equipLevelThreshold: number | null;
};

export type WizardPreviewSummary = {
  selectedMapCount: number;
  matchedItemCount: number;
  skipLootCount: number;
  autoSellCount: number;
  protectCount: number;
  zeroPriceSkippedCount: number;
  protectedCurrentSeasonCount: number;
  clearedDefaultProtectedCount: number;
  retainedUserCustomCount: number;
  defaultSellMiscCount: number;
  categoryCounts: Record<ItemCategory, number>;
};

export type WizardBuildResult = {
  workspace: Workspace;
  exportNamedStates: Array<{ name: string; state: ItemState }>;
  summary: WizardPreviewSummary;
};

export type WizardExamples = {
  legacyRaids: string[];
  legacyFiveMan: string[];
  currentFiveMan: string[];
  current10N: string[];
  zeroPriceEquip: string[];
  byCategory: Record<ItemCategory, string[]>;
};

const PREFERRED_LEGACY_RAIDS: Record<GameClient, readonly string[]> = {
  std: ['会战弓月城', '太极宫', '冷龙峰', '九老洞', '一之窟'],
  origin: ['大明宫', '血战天策·决战', '剑湖宫', '秦皇陵'],
};

const PREFERRED_LEGACY_FIVE: Record<GameClient, readonly string[]> = {
  std: ['獭山岛', '不染窟', '冰川宫宝库', '天龙寺'],
  origin: ['雁门关之役', '华清宫', '一线天', '流离岛'],
};

const PREFERRED_ZERO_PRICE_EQUIP: readonly string[] = [
  '丘墟冠', '凝息衣', '云散剑', '万槊枪', '凌踪冠',
];

const PREFERRED_ITEM_EXAMPLES: Partial<Record<ItemCategory, readonly string[]>> = {
  specialWeapon: ['炎枪重黎', '腾空', '圆月双角', '五相斩', '九龙升景'],
  specialDrop: ['金红狩命', '秋声烛影', '三味净琉璃', '御马踏金', '凰影赤骥·绯影', '卦预乾坤'],
  bigIron: ['化玉玄晶', '醉月玄晶', '天乙玄晶', '太一玄晶', '归墟玄晶'],
  smallIron: ['天外陨铁', '星雷陨铁', '乌金陨铁', '星络陨铁'],
  pet: ['大眼崽', '小红一百', '木木', '亢狼', '唐大锤', '玄武'],
  furniture: ['九天阖闾', '一统志', '万象包罗', '争衔珠摆灯'],
  material: ['五行石（六级）', '五行石（五级）', '五行石（四级）', '五彩墨', '丝绸'],
  currency: ['框义符·月', '匡义符·月', '上品茶饼·兑', '兵甲图谱', '养心丹'],
};

const NORMALIZED_DEFAULT_PROTECTED_SET: ReadonlySet<string> = new Set(
  DEFAULT_PROTECTED_ITEMS.map(normalizeItemName),
);

const NORMALIZED_DEFAULT_SELL_ITEMS: ReadonlyArray<{ id: string; name: string }> = DEFAULT_SELL_ITEMS.map((name) => ({
  id: normalizeItemName(name),
  name,
}));

const NORMALIZED_DEFAULT_SELL_SET: ReadonlySet<string> = new Set(
  NORMALIZED_DEFAULT_SELL_ITEMS.map((entry) => entry.id),
);

const EMPTY_BOSS_SET: ReadonlySet<string> = new Set();

function pickUniqueMapNames(
  maps: readonly CatalogMap[],
  preferred: readonly string[],
  limit: number,
): string[] {
  const uniqueNames = [...new Set(sortByMapIdDesc(maps).map((map) => map.name))];
  const available = new Set(uniqueNames);
  const picked: string[] = [];
  for (const name of preferred) {
    if (available.has(name) && !picked.includes(name)) {
      picked.push(name);
      if (picked.length >= limit) return picked;
    }
  }
  for (const name of uniqueNames) {
    if (!picked.includes(name)) {
      picked.push(name);
      if (picked.length >= limit) break;
    }
  }
  return picked;
}

function pickCategoryExamplesFromBucket(
  inCategory: readonly CatalogItem[],
  category: ItemCategory,
  limit = 3,
): string[] {
  if (inCategory.length === 0) return [];
  const availableNames = new Set(inCategory.map((item) => item.name));
  const picked: string[] = [];
  const preferred = PREFERRED_ITEM_EXAMPLES[category] ?? [];
  for (const name of preferred) {
    if (availableNames.has(name) && !picked.includes(name)) {
      picked.push(name);
      if (picked.length >= limit) return picked;
    }
  }
  for (const item of inCategory) {
    if (!picked.includes(item.name)) {
      picked.push(item.name);
      if (picked.length >= limit) break;
    }
  }
  return picked;
}

/**
 * 从当前客户端真实目录中抽取高辨识度的副本与物品代表名，用于向导各步骤内联举例。
 */
export function getWizardExamples(snapshot: CatalogSnapshot, client: GameClient): WizardExamples {
  const scopeMaps = partitionWizardScopeMaps(snapshot.maps, client);
  const itemsByCategory = new Map<ItemCategory, CatalogItem[]>();
  const zeroPriceItems: CatalogItem[] = [];
  const zeroAvailable = new Set<string>();

  for (const item of snapshot.items) {
    let bucket = itemsByCategory.get(item.category);
    if (!bucket) {
      bucket = [];
      itemsByCategory.set(item.category, bucket);
    }
    bucket.push(item);
    if (item.hasZeroPriceVariant) {
      zeroPriceItems.push(item);
      zeroAvailable.add(item.name);
    }
  }

  const zeroPriceEquip: string[] = [];
  for (const name of PREFERRED_ZERO_PRICE_EQUIP) {
    if (zeroAvailable.has(name) && !zeroPriceEquip.includes(name)) {
      zeroPriceEquip.push(name);
      if (zeroPriceEquip.length >= 3) break;
    }
  }
  if (zeroPriceEquip.length < 3) {
    for (const item of zeroPriceItems) {
      if (!zeroPriceEquip.includes(item.name)) {
        zeroPriceEquip.push(item.name);
        if (zeroPriceEquip.length >= 3) break;
      }
    }
  }

  const byCategory = {} as Record<ItemCategory, string[]>;
  for (const category of CATEGORY_ORDER) {
    byCategory[category] = pickCategoryExamplesFromBucket(itemsByCategory.get(category) ?? [], category, 3);
  }

  return {
    legacyRaids: pickUniqueMapNames(scopeMaps.legacyRaidMaps, PREFERRED_LEGACY_RAIDS[client], 3),
    legacyFiveMan: pickUniqueMapNames(scopeMaps.legacyFiveMaps, PREFERRED_LEGACY_FIVE[client], 3),
    currentFiveMan: pickUniqueMapNames(scopeMaps.currentFiveMaps, [], 4),
    current10N: pickUniqueMapNames(scopeMaps.current10NMaps, [], 4),
    zeroPriceEquip,
    byCategory,
  };
}

export const WIZARD_MISC_CATEGORY_ORDER: readonly ItemCategory[] = [
  'bigIron',
  'smallIron',
  'pet',
  'furniture',
  'recipe',
  'bigEnchant',
  'smallEnchant',
  'material',
  'consumable',
  'companion',
  'currency',
  'task',
  'other',
  'unknown',
];

export const WIZARD_CATEGORY_LABELS: Partial<Record<ItemCategory, string>> = {
  bigIron: '玄晶',
};

export const WIZARD_CATEGORY_HINTS: Record<ItemCategory, string> = {
  equipment: '含特效腰坠',
  equipmentExchange: '门派套装牌子',
  specialWeapon: '特效武器及升级',
  specialDrop: '挂件、坐骑、饰物',
  bigIron: '橙武玄晶',
  pet: '掉落宠物',
  furniture: '家园家具',
  recipe: '书籍与配方',
  bigEnchant: '旧版大附魔',
  smallEnchant: '磨石等小附魔',
  smallIron: '小铁 / 陨铁',
  material: '生活材料',
  consumable: '药品与小吃',
  companion: '侠客养成道具',
  currency: '数值与货币',
  task: '任务道具',
  other: '其他杂项',
  unknown: '待归类物品',
};

function sortByMapIdDesc(maps: readonly CatalogMap[]): CatalogMap[] {
  return [...maps].sort((left, right) => right.mapId - left.mapId);
}

function createZeroCategoryCounts(): Record<ItemCategory, number> {
  return Object.fromEntries(CATEGORY_ORDER.map((category) => [category, 0])) as Record<ItemCategory, number>;
}

function partitionWizardScopeMaps(maps: readonly CatalogMap[], client: GameClient) {
  const currentSeason = getCurrentSeasonGroup(maps, client);
  const legacyMaps = getLegacyMaps(maps, client);
  const legacyRaidMaps: CatalogMap[] = [];
  const legacyFiveMaps: CatalogMap[] = [];
  for (const map of legacyMaps) {
    if (classifyMapDifficulty(map.difficulty) === 'five') {
      legacyFiveMaps.push(map);
    } else {
      legacyRaidMaps.push(map);
    }
  }

  const currentFiveMaps: CatalogMap[] = [];
  const current10NUnsorted: CatalogMap[] = [];
  for (const map of currentSeason.maps ?? []) {
    const group = classifyMapDifficulty(map.difficulty);
    if (group === 'five') {
      currentFiveMaps.push(map);
    } else if (group === '10-normal') {
      current10NUnsorted.push(map);
    }
  }

  return {
    currentSeasonName: currentSeason.name,
    currentSeasonLabel: currentSeason.label,
    legacyRaidMaps,
    legacyFiveMaps,
    currentFiveMaps,
    current10NMaps: sortByMapIdDesc(current10NUnsorted),
  };
}

export function getWizardScopeContext(
  maps: readonly CatalogMap[],
  items: readonly CatalogItem[],
  client: GameClient,
): WizardScopeContext {
  const scopeMaps = partitionWizardScopeMaps(maps, client);
  const hasZeroPriceItems = items.some((item) => Boolean(item.hasZeroPriceVariant));
  const equipLevelThreshold = getCurrentSeasonEquipLevelThreshold(maps, items, client);

  return {
    ...scopeMaps,
    hasZeroPriceItems,
    equipLevelThreshold,
  };
}

export function createDefaultCategoryPolicies(): Record<ItemCategory, WizardCategoryPolicy> {
  const policies = {} as Record<ItemCategory, WizardCategoryPolicy>;
  for (const category of CATEGORY_ORDER) {
    if (category === 'equipment') {
      policies[category] = { skipLoot: false, disposition: 'autoSell' };
    } else if (category === 'equipmentExchange') {
      policies[category] = { skipLoot: true, disposition: 'none' };
    } else if (
      category === 'specialWeapon'
      || category === 'specialDrop'
      || category === 'bigIron'
      || category === 'pet'
      || category === 'furniture'
    ) {
      policies[category] = { skipLoot: false, disposition: 'protect' };
    } else {
      policies[category] = { skipLoot: false, disposition: 'none' };
    }
  }
  return policies;
}

export function createDefaultWizardAnswers(
  maps: readonly CatalogMap[],
  items: readonly CatalogItem[],
  client: GameClient,
): WizardAnswers {
  const ctx = getWizardScopeContext(maps, items, client);
  return {
    includeLegacyRaids: true,
    includeLegacyFiveMan: true,
    includeCurrentFiveMan: false,
    includeCurrent10N: false,
    selectedCurrent10NMapIds: ctx.current10NMaps.map((map) => map.mapId),
    skipZeroPriceAutoSell: false,
    keepDefaultSellMisc: true,
    categoryPolicies: createDefaultCategoryPolicies(),
  };
}

export function resolveWizardSelectedMapIds(
  maps: readonly CatalogMap[],
  client: GameClient,
  answers: Pick<WizardAnswers, 'includeLegacyRaids' | 'includeLegacyFiveMan' | 'includeCurrentFiveMan' | 'includeCurrent10N' | 'selectedCurrent10NMapIds'>,
): number[] {
  const currentSeason = getCurrentSeasonGroup(maps, client);
  const legacyMaps = getLegacyMaps(maps, client);
  const selected = new Set<number>();

  if (answers.includeLegacyRaids) {
    for (const map of legacyMaps) {
      if (classifyMapDifficulty(map.difficulty) !== 'five') {
        selected.add(map.mapId);
      }
    }
  }

  if (answers.includeLegacyFiveMan) {
    for (const map of legacyMaps) {
      if (classifyMapDifficulty(map.difficulty) === 'five') {
        selected.add(map.mapId);
      }
    }
  }

  if (answers.includeCurrentFiveMan) {
    for (const map of currentSeason.maps ?? []) {
      if (classifyMapDifficulty(map.difficulty) === 'five') {
        selected.add(map.mapId);
      }
    }
  }

  if (answers.includeCurrent10N) {
    const allowed10N = new Set(
      (currentSeason.maps ?? [])
        .filter((map) => classifyMapDifficulty(map.difficulty) === '10-normal')
        .map((map) => map.mapId),
    );
    for (const mapId of answers.selectedCurrent10NMapIds) {
      if (allowed10N.has(mapId)) {
        selected.add(mapId);
      }
    }
  }

  return [...selected];
}

export function buildWizardWorkspaceResult(
  currentWorkspace: Workspace,
  snapshot: CatalogSnapshot,
  client: GameClient,
  answers: WizardAnswers,
  now: Date = new Date(),
): WizardBuildResult {
  const timestamp = now.toISOString();
  const currentStateMap = stateMapFromWorkspace(currentWorkspace);

  // 单次扫描当前自定义物品：建立索引、统计被清理的 21 项系统默认保护、提取用户个人自定义项
  const currentCustomById = new Map<string, CustomItem>();
  const clearedDefaultProtectedIds = new Set<string>();
  const userCustomItems: CustomItem[] = [];
  for (const item of currentWorkspace.customItems) {
    const id = normalizeItemName(item.id);
    currentCustomById.set(id, item);
    if (NORMALIZED_DEFAULT_PROTECTED_SET.has(id)) {
      clearedDefaultProtectedIds.add(id);
    } else if (!NORMALIZED_DEFAULT_SELL_SET.has(id)) {
      userCustomItems.push({ ...item, id });
    }
  }

  // 单次扫描当前自定义覆写：统计默认保护清理、保留个人覆写
  const nextCustomOverrideSet = new Set<string>();
  let hasUserCustomOverride = false;
  for (const overrideId of currentWorkspace.customOverrides) {
    const id = normalizeItemName(overrideId);
    if (NORMALIZED_DEFAULT_PROTECTED_SET.has(id)) {
      clearedDefaultProtectedIds.add(id);
    } else if (!NORMALIZED_DEFAULT_SELL_SET.has(id)) {
      nextCustomOverrideSet.add(id);
      hasUserCustomOverride = true;
    }
  }

  // 合并用户个人自定义项与可选的 19 项插件默认杂物出售，同时构建索引与覆写集合
  const nextCustomItems: CustomItem[] = [...userCustomItems];
  const customItemById = new Map<string, CustomItem>();
  for (const item of userCustomItems) {
    nextCustomOverrideSet.add(item.id);
    customItemById.set(item.id, item);
  }

  let defaultSellMiscCount = 0;
  if (answers.keepDefaultSellMisc) {
    for (const { id, name } of NORMALIZED_DEFAULT_SELL_ITEMS) {
      const existing = currentCustomById.get(id);
      const entry: CustomItem = existing
        ? { ...existing, id }
        : {
            id,
            name,
            category: 'other',
            note: '插件默认出售',
            createdAt: timestamp,
          };
      nextCustomItems.push(entry);
      nextCustomOverrideSet.add(id);
      customItemById.set(id, entry);
    }
    defaultSellMiscCount = NORMALIZED_DEFAULT_SELL_ITEMS.length;
  }
  const nextCustomOverrides = [...nextCustomOverrideSet];

  // 初始化状态表：统计状态表中残留的默认保护清理，保留个人自定义项状态 + 可选写入默认杂物出售
  const nextStateMap = new Map<string, ItemState>();
  for (const [id, state] of currentStateMap) {
    if (NORMALIZED_DEFAULT_PROTECTED_SET.has(id)) {
      clearedDefaultProtectedIds.add(id);
      continue;
    }
    if (NORMALIZED_DEFAULT_SELL_SET.has(id)) continue;
    if (nextCustomOverrideSet.has(id)) {
      nextStateMap.set(id, cloneState(state));
    }
  }
  if (answers.keepDefaultSellMisc) {
    for (const { id } of NORMALIZED_DEFAULT_SELL_ITEMS) {
      nextStateMap.set(id, { skipLoot: false, autoSell: true, protect: false });
    }
  }

  // 计算所选副本与当前赛季防误伤保护上下文（仅在 buildCurrentSeasonProtection 内部按需算一次品级门槛）
  const selectedDungeonMapIds = resolveWizardSelectedMapIds(snapshot.maps, client, answers);
  const selectedMapSet = new Set(selectedDungeonMapIds);
  const protection = buildCurrentSeasonProtection(
    snapshot.maps,
    snapshot.items,
    client,
    selectedMapSet,
    EMPTY_BOSS_SET,
  );

  const categoryCounts = createZeroCategoryCounts();
  const matchedCatalogItems = new Map<string, CatalogItem>();
  let matchedItemCount = 0;
  let protectedCurrentSeasonCount = 0;
  let hasZeroPriceItems = false;

  for (const item of snapshot.items) {
    if (!hasZeroPriceItems && item.hasZeroPriceVariant) {
      hasZeroPriceItems = true;
    }
    if (nextCustomOverrideSet.has(item.id)) {
      if (nextStateMap.has(item.id)) {
        matchedCatalogItems.set(item.id, item);
      }
      continue;
    }
    if (!item.sources || !item.sources.some((source) => selectedMapSet.has(source.mapId))) continue;
    if (isProtectedByUncheckedCurrentSeason(item, protection)) {
      protectedCurrentSeasonCount += 1;
      continue;
    }

    matchedItemCount += 1;
    categoryCounts[item.category] += 1;

    const policy = answers.categoryPolicies[item.category];
    if (!policy) continue;
    const state: ItemState = {
      skipLoot: policy.skipLoot,
      autoSell: policy.disposition === 'autoSell',
      protect: policy.disposition === 'protect',
    };
    assertValidState(state);
    if (state.skipLoot || state.autoSell || state.protect) {
      nextStateMap.set(item.id, state);
      matchedCatalogItems.set(item.id, item);
    }
  }

  const includeCustomScope = nextCustomItems.length > 0 || hasUserCustomOverride;
  const nextSelectedMapIds = [
    ...(includeCustomScope ? [CUSTOM_SCOPE_ID] : []),
    ...selectedDungeonMapIds,
  ];
  const effectiveSkipZeroPrice = hasZeroPriceItems
    && answers.categoryPolicies.equipment.disposition === 'autoSell'
    ? answers.skipZeroPriceAutoSell
    : false;

  const baseWorkspace: Workspace = {
    ...currentWorkspace,
    customItems: nextCustomItems,
    customOverrides: nextCustomOverrides,
    selectedMapIds: nextSelectedMapIds,
    selectedBossKeys: [],
    ui: {
      ...currentWorkspace.ui,
      skipZeroPriceAutoSell: effectiveSkipZeroPrice,
    },
    updatedAt: timestamp,
  };
  const nextWorkspace = workspaceWithStateMap(baseWorkspace, nextStateMap);

  // 使用与 LootForgeApp 导出完全一致的 resolveExportState 生成最终导出名单与预览统计
  const exportNamedStates: Array<{ name: string; state: ItemState }> = [];
  let skipLootCount = 0;
  let autoSellCount = 0;
  let protectCount = 0;
  let zeroPriceSkippedCount = 0;

  for (const [id, state] of nextWorkspace.itemStates) {
    if (!state.skipLoot && !state.autoSell && !state.protect) continue;
    const item = matchedCatalogItems.get(id);
    const isCustomPriority = nextCustomOverrideSet.has(id);
    const resolved = resolveExportState(
      item ?? { category: 'unknown' },
      state,
      effectiveSkipZeroPrice,
      isCustomPriority,
    );
    if (resolved.skippedZeroPriceAutoSell) {
      zeroPriceSkippedCount += 1;
    }
    if (resolved.state.skipLoot || resolved.state.autoSell || resolved.state.protect) {
      if (resolved.state.skipLoot) skipLootCount += 1;
      if (resolved.state.autoSell) autoSellCount += 1;
      if (resolved.state.protect) protectCount += 1;
      exportNamedStates.push({
        name: item?.name ?? customItemById.get(id)?.name ?? id,
        state: resolved.state,
      });
    }
  }

  return {
    workspace: nextWorkspace,
    exportNamedStates,
    summary: {
      selectedMapCount: selectedDungeonMapIds.length,
      matchedItemCount,
      skipLootCount,
      autoSellCount,
      protectCount,
      zeroPriceSkippedCount,
      protectedCurrentSeasonCount,
      clearedDefaultProtectedCount: clearedDefaultProtectedIds.size,
      retainedUserCustomCount: userCustomItems.length,
      defaultSellMiscCount,
      categoryCounts,
    },
  };
}
