import type {
  CatalogDifficultyGroup,
  CatalogDifficultyGroupId,
  CatalogEra,
  CatalogEraId,
  CatalogItem,
  CatalogLevelGroup,
  CatalogLevelGroupId,
  CatalogMap,
} from '../domain/types';
// `with { type: 'json' }` 让 Node ESM 也能直接加载本模块（重分类脚本依赖）。
import VERSION_RULES from './version-rules.json' with { type: 'json' };

export type LevelGroup = CatalogLevelGroup;
export type LevelGroupId = CatalogLevelGroupId;
export type DifficultyGroup = CatalogDifficultyGroup;
export type DifficultyGroupId = CatalogDifficultyGroupId;

export const ERA_DEFINITIONS: Record<CatalogEraId, CatalogEra> = {
  yu: {
    id: 'yu',
    name: '鱼历',
    badge: '鱼历',
    description: '等级压缩新时代 (Lv.50~)',
    order: 1,
  },
  wei: {
    id: 'wei',
    name: '炜历',
    badge: '炜历',
    description: '经典前尘时代 (Lv.70~Lv.130)',
    order: 2,
  },
};

const levelGroup = (
  id: Exclude<CatalogLevelGroupId, 'unknown'>,
  level: number,
  expansions: readonly string[],
  era: CatalogEraId = 'wei',
): CatalogLevelGroup => {
  const eraInfo = ERA_DEFINITIONS[era];
  const title = expansions[0] ?? `Lv.${level}`;
  const label = `『${title}』（${eraInfo.name} Lv.${level}）`;
  return {
    id,
    era,
    eraName: eraInfo.name,
    level,
    name: title,
    title,
    label,
    expansions,
  };
};

/**
 * The canonical chronological level order used by the catalog tree.
 * Yu Era (Lv.50) is ordered first as the latest epoch, followed by the Wei Era (Lv.130 down to Lv.70).
 */
export const LEVEL_GROUPS = [
  levelGroup('yu-50', 50, ['苍生铸世', '鱼历50级', '鱼历新时代', '鱼历全新时代'], 'yu'),
  levelGroup('lv-130', 130, ['丝路风语'], 'wei'),
  levelGroup('lv-120', 120, ['横刀断浪'], 'wei'),
  levelGroup('lv-110', 110, ['奉天证道'], 'wei'),
  levelGroup('lv-100', 100, ['世外蓬莱'], 'wei'),
  levelGroup('lv-95', 95, ['剑胆琴心', '风骨霸刀', '日月凌空', '重制版'], 'wei'),
  levelGroup('lv-90', 90, ['安史之乱', '苍雪龙城', '血战天策', '逐鹿中原'], 'wei'),
  levelGroup('lv-80', 80, ['巴蜀风云', '日月明尊', '一代宗师', '烛火燎天'], 'wei'),
  levelGroup('lv-70', 70, ['风起稻香'], 'wei'),
] as const satisfies readonly CatalogLevelGroup[];

export const CATALOG_LEVEL_GROUPS = LEVEL_GROUPS;

export const UNKNOWN_LEVEL_GROUP: CatalogLevelGroup = {
  id: 'unknown',
  era: 'unknown',
  eraName: '未知纪元',
  level: null,
  name: '未知版本',
  title: '未知版本',
  label: '『未知版本』（未知等级）',
  expansions: [],
};

const LEVEL_GROUP_BY_EXPANSION = new Map<string, CatalogLevelGroup>();
for (const group of LEVEL_GROUPS) {
  for (const expansion of group.expansions) LEVEL_GROUP_BY_EXPANSION.set(expansion, group);
}

function fallbackLevelGroup(expansion: string): CatalogLevelGroup {
  if (!expansion) return UNKNOWN_LEVEL_GROUP;
  const label = `『${expansion}』（未知等级）`;
  return {
    ...UNKNOWN_LEVEL_GROUP,
    name: expansion,
    title: expansion,
    label,
    expansions: [expansion],
  };
}

/** Find the canonical level group for an expansion without dropping unknown versions. */
export function getLevelGroup(expansion: string | null | undefined): CatalogLevelGroup {
  const normalized = typeof expansion === 'string' ? expansion.trim() : '';
  return LEVEL_GROUP_BY_EXPANSION.get(normalized) ?? fallbackLevelGroup(normalized);
}

export const findLevelGroup = getLevelGroup;
export const findLevelGroupByExpansion = getLevelGroup;

export type MapsByLevel<TMap extends Pick<CatalogMap, 'expansion'>> = CatalogLevelGroup & {
  maps: TMap[];
};

function copyLevelGroup(group: CatalogLevelGroup): CatalogLevelGroup {
  return { ...group, expansions: [...group.expansions] };
}

function unknownGroupForMaps<TMap extends Pick<CatalogMap, 'expansion'>>(maps: readonly TMap[]): CatalogLevelGroup {
  const expansions = [...new Set(maps.map((map) => map.expansion.trim() || '未知版本'))];
  if (expansions.length === 1 && expansions[0] !== '未知版本') return fallbackLevelGroup(expansions[0]);
  return { ...UNKNOWN_LEVEL_GROUP, expansions };
}

export const ORIGIN_LEVEL_GROUPS: readonly CatalogLevelGroup[] = [
  {
    id: 'lv-95',
    era: 'unknown',
    eraName: '',
    level: 95,
    name: '剑胆琴心',
    title: '剑胆琴心',
    label: '『剑胆琴心』（Lv.95）',
    expansions: ['剑胆琴心', '弈血上阳', '风骨霸刀', '日月凌空', '重制版'],
  },
  {
    id: 'lv-90',
    era: 'unknown',
    eraName: '',
    level: 90,
    name: '安史之乱',
    title: '安史之乱',
    label: '『安史之乱』（Lv.90）',
    expansions: ['安史之乱', '苍雪龙城', '血战天策', '逐鹿中原'],
  },
  {
    id: 'lv-80',
    era: 'unknown',
    eraName: '',
    level: 80,
    name: '巴蜀风云',
    title: '巴蜀风云',
    label: '『巴蜀风云』（Lv.80）',
    expansions: ['巴蜀风云', '日月明尊', '一代宗师', '烛火燎天'],
  },
  {
    id: 'lv-70',
    era: 'unknown',
    eraName: '',
    level: 70,
    name: '风起稻香',
    title: '风起稻香',
    label: '『风起稻香』（Lv.70）',
    expansions: ['风起稻香'],
  },
];

/**
 * Group maps in the fixed level order. All canonical buckets are returned,
 * including empty ones; an unknown bucket is appended only when it contains
 * maps so that imported/future data remains visible.
 */
export function groupMapsByLevel<TMap extends Pick<CatalogMap, 'expansion'>>(
  maps: readonly TMap[],
  client: 'std' | 'origin' = 'std',
): MapsByLevel<TMap>[] {
  const groups = client === 'origin' ? ORIGIN_LEVEL_GROUPS : LEVEL_GROUPS;
  const buckets = new Map<CatalogLevelGroupId, TMap[]>();
  for (const group of groups) buckets.set(group.id, []);
  const unknownMaps: TMap[] = [];

  for (const map of maps) {
    const group = getLevelGroup(map.expansion);
    if (group.id === 'unknown' || !buckets.has(group.id)) unknownMaps.push(map);
    else buckets.get(group.id)?.push(map);
  }

  const result = groups.map((group) => ({
    ...copyLevelGroup(group),
    maps: buckets.get(group.id) ?? [],
  }));
  if (unknownMaps.length > 0) result.push({ ...unknownGroupForMaps(unknownMaps), maps: unknownMaps });
  return result;
}

/**
 * 获取当前活跃的最新赛季等级组。
 * 优先在数据中查找第一个有地图的已知等级组（按时间线最新排序）；若无地图则返回时间线首个等级组。
 */
export function getCurrentSeasonGroup<TMap extends Pick<CatalogMap, 'expansion'>>(
  maps: readonly TMap[],
  client?: 'std' | 'origin',
): MapsByLevel<TMap>;
export function getCurrentSeasonGroup(client?: 'std' | 'origin'): CatalogLevelGroup;
export function getCurrentSeasonGroup<TMap extends Pick<CatalogMap, 'expansion'>>(
  mapsOrClient?: readonly TMap[] | 'std' | 'origin',
  clientArg?: 'std' | 'origin',
): MapsByLevel<TMap> | CatalogLevelGroup {
  const maps = Array.isArray(mapsOrClient) ? mapsOrClient : undefined;
  const client = (typeof mapsOrClient === 'string' ? mapsOrClient : clientArg) ?? 'std';
  // 旗舰端当前处于苍生铸世赛季（yu-50），默认活跃赛季为 yu-50
  const defaultGroup = client === 'origin'
    ? ORIGIN_LEVEL_GROUPS[0]
    : (LEVEL_GROUPS.find((g) => g.id === 'yu-50') ?? LEVEL_GROUPS[0]);

  if (maps) {
    if (maps.length === 0) return { ...copyLevelGroup(defaultGroup), maps: [] };
    const grouped = groupMapsByLevel(maps, client);
    if (client !== 'origin') {
      const activeSeason = grouped.find((g) => g.id === 'yu-50' && g.maps.length > 0);
      if (activeSeason) return activeSeason;
    }
    const activeFirst = grouped.find((g) => g.id !== 'unknown' && g.maps.length > 0);
    if (activeFirst) return activeFirst;
    return { ...copyLevelGroup(defaultGroup), maps: [] };
  }
  return defaultGroup;
}

/**
 * 判断指定等级组是否属于历史前尘老本（即非当前活跃赛季）。
 */
export function isLegacyLevelGroup(
  group: Pick<CatalogLevelGroup, 'id'>,
  currentSeasonId?: CatalogLevelGroupId,
): boolean {
  if (group.id === 'unknown') return false;
  const activeId = currentSeasonId ?? (LEVEL_GROUPS.find((g) => g.id === 'yu-50')?.id ?? LEVEL_GROUPS[0].id);
  return group.id !== activeId;
}

/**
 * 筛选属于前尘老副本的地图（自动排除当前活跃最新赛季）。
 */
export function getLegacyMaps<TMap extends Pick<CatalogMap, 'expansion'>>(
  maps: readonly TMap[],
  client: 'std' | 'origin' = 'std',
): TMap[] {
  const currentSeason = getCurrentSeasonGroup(maps, client);
  return maps.filter((map) => {
    const group = getLevelGroup(map.expansion);
    return group.id !== 'unknown' && group.id !== currentSeason.id;
  });
}

function shanghaiShortDate(now: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: '2-digit', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map((part) => [part.type, part.value]));
  return `${parts.year}${parts.month}${parts.day}`;
}

/**
 * Rebuilds the standardized data-pack name for legacy snapshots and unknown
 * versions. Newly crawled snapshots already carry a crawl-time version tag.
 */
export function formatCatalogVersion(
  version: string,
  client: 'std' | 'origin' = 'std',
  now: Date = new Date(),
): string {
  if (!version || version === 'loading') return 'Data.载入中…';
  if (version.startsWith('data.')) return version;

  const current = getCurrentSeasonGroup(client);
  const dateSuffix = shanghaiShortDate(now);
  const rule = VERSION_RULES[client];
  const legacySeason = rule?.season ?? 'v1';
  return `data.${client === 'origin' ? '缘起' : '旗舰'}_${current.name}_${legacySeason}_${dateSuffix}`;
}

/**
 * 筛选所有来源均属于前尘老本的装备（不含当前活跃赛季掉落）。
 */
export function getLegacyEquipment<TItem extends Pick<CatalogItem, 'sources' | 'category'>>(
  items: readonly TItem[],
  maps?: readonly Pick<CatalogMap, 'expansion'>[],
): TItem[] {
  const currentSeason = maps && maps.length > 0 ? getCurrentSeasonGroup(maps) : getCurrentSeasonGroup();
  return items.filter((item) => {
    if (item.category !== 'equipment') return false;
    if (!item.sources || item.sources.length === 0) return false;
    const groups = item.sources.map((s) => getLevelGroup(s.expansion));
    const hasKnownSources = groups.some((g) => g.id !== 'unknown');
    if (!hasKnownSources) return false;
    return groups.every((g) => g.id === 'unknown' || g.id !== currentSeason.id);
  });
}

const difficultyGroup = (
  id: CatalogDifficultyGroupId,
  label: string,
  difficulties: readonly string[],
): CatalogDifficultyGroup => ({ id, name: label, label, difficulties });

/** The canonical difficulty order; callers may filter buckets whose maps are empty. */
export const DIFFICULTY_GROUPS = [
  difficultyGroup('five', '5人秘境', ['5人普通', '5人英雄', '5人挑战', '历程5人普通', '5人家园']),
  difficultyGroup('10-normal', '10人普通秘境', ['10人普通']),
  difficultyGroup('10-hero', '10人英雄秘境', ['10人英雄']),
  difficultyGroup('10-challenge', '10人挑战秘境', ['10人挑战']),
  difficultyGroup('25-normal', '25人普通秘境', ['25人普通']),
  difficultyGroup('25-hero', '25人英雄秘境', ['25人英雄']),
  difficultyGroup('25-challenge', '25人挑战秘境', ['25人挑战']),
  difficultyGroup('other', '其他秘境', []),
] as const satisfies readonly CatalogDifficultyGroup[];

export const CATALOG_DIFFICULTY_GROUPS = DIFFICULTY_GROUPS;

const DIFFICULTY_TO_GROUP = new Map<string, CatalogDifficultyGroupId>();
for (const group of DIFFICULTY_GROUPS) {
  for (const difficulty of group.difficulties) DIFFICULTY_TO_GROUP.set(difficulty, group.id);
}

/** Classify a raw difficulty while retaining unsupported values in `other`. */
export function classifyMapDifficulty(difficulty: string | null | undefined): CatalogDifficultyGroupId {
  const normalized = typeof difficulty === 'string' ? difficulty.trim() : '';
  return DIFFICULTY_TO_GROUP.get(normalized) ?? 'other';
}

export function getDifficultyGroup(difficulty: string | null | undefined): CatalogDifficultyGroup {
  const id = classifyMapDifficulty(difficulty);
  return DIFFICULTY_GROUPS.find((group) => group.id === id) ?? DIFFICULTY_GROUPS[DIFFICULTY_GROUPS.length - 1];
}

export const findDifficultyGroup = getDifficultyGroup;

export type MapsByDifficulty<TMap extends Pick<CatalogMap, 'difficulty' | 'mapId'>> = CatalogDifficultyGroup & {
  maps: TMap[];
};

function sortMapsByMapIdDescending<TMap extends Pick<CatalogMap, 'mapId'>>(maps: readonly TMap[]): TMap[] {
  return maps
    .map((map, index) => ({ map, index }))
    .sort((left, right) => right.map.mapId - left.map.mapId || left.index - right.index)
    .map(({ map }) => map);
}

/** Group maps in the fixed difficulty order, preserving empty buckets. */
export function groupMapsByDifficulty<TMap extends Pick<CatalogMap, 'difficulty' | 'mapId'>>(
  maps: readonly TMap[],
): MapsByDifficulty<TMap>[] {
  const buckets = new Map<CatalogDifficultyGroupId, TMap[]>();
  for (const group of DIFFICULTY_GROUPS) buckets.set(group.id, []);

  for (const map of maps) buckets.get(classifyMapDifficulty(map.difficulty))?.push(map);

  return DIFFICULTY_GROUPS.map((group) => ({
    ...group,
    difficulties: [...group.difficulties],
    maps: group.id === 'five' || group.id === 'other'
      ? buckets.get(group.id) ?? []
      : sortMapsByMapIdDescending(buckets.get(group.id) ?? []),
  }));
}

export type CurrentSeasonProtection = {
  /** 当前活跃赛季等级组 ID */
  currentSeasonId: CatalogLevelGroupId;
  /** 当前活跃赛季下的全部副本 mapId */
  currentSeasonMapIds: ReadonlySet<number>;
  /**
   * 当赛季 10 人普通秘境装备品级门槛（如旗舰版『苍生铸世』为 965 品）。
   * 仅在当前赛季 10 人普通秘境未被勾选、且门槛严格高于历史 25 人老团本最高品级时生效；
   * 否则为 null（不按品级拦截）。
   */
  protectedEquipLevelThreshold: number | null;
  /** 用户已勾选的副本 ID 集合（含自定义） */
  selectedMaps: ReadonlySet<number>;
  /** 用户已勾选的单 Boss 键集合（`${mapId}:${encodeURIComponent(bossName)}`） */
  selectedBosses: ReadonlySet<string>;
};

const LEGACY_25_DIFFICULTIES = new Set<CatalogDifficultyGroupId>(['25-normal', '25-hero', '25-challenge']);

/**
 * 动态推导当前赛季 10 人普通秘境装备的最低品级门槛（用于拦截武林通鉴等老本同步掉落的当赛季装备）。
 * 若当前赛季无 10 人普通秘境装备，或门槛不高于历史 25 人团本最高品级，则返回 null（安全降级，不误伤老装备）。
 */
export function getCurrentSeasonEquipLevelThreshold(
  maps: readonly Pick<CatalogMap, 'mapId' | 'expansion' | 'difficulty'>[],
  items: readonly Pick<CatalogItem, 'category' | 'itemLevel' | 'itemLevelMin' | 'itemLevelMax' | 'sources'>[],
  client: 'std' | 'origin' = 'std',
): number | null {
  if (maps.length === 0 || items.length === 0) return null;
  const currentSeason = getCurrentSeasonGroup(maps, client);
  const seasonMaps = currentSeason.maps ?? [];
  if (seasonMaps.length === 0) return null;

  const currentSeasonMapIds = new Set(seasonMaps.map((map) => map.mapId));
  const currentSeason10NMapIds = new Set(
    seasonMaps
      .filter((map) => classifyMapDifficulty(map.difficulty) === '10-normal')
      .map((map) => map.mapId),
  );
  if (currentSeason10NMapIds.size === 0) return null;

  const legacy25MapIds = new Set(
    maps
      .filter((map) => !currentSeasonMapIds.has(map.mapId) && LEGACY_25_DIFFICULTIES.has(classifyMapDifficulty(map.difficulty)))
      .map((map) => map.mapId),
  );

  let legacy25MaxLevel = 0;
  let currentSeason10NMinLevel = Number.POSITIVE_INFINITY;

  for (const item of items) {
    if (item.category !== 'equipment' || !item.sources || item.sources.length === 0) continue;

    const minLevel = item.itemLevelMin ?? item.itemLevel;
    const maxLevel = item.itemLevelMax ?? item.itemLevel;

    if (typeof minLevel === 'number' && Number.isFinite(minLevel)) {
      if (item.sources.some((source) => currentSeason10NMapIds.has(source.mapId))) {
        if (minLevel < currentSeason10NMinLevel) currentSeason10NMinLevel = minLevel;
      }
    }

    if (typeof maxLevel === 'number' && Number.isFinite(maxLevel) && legacy25MapIds.size > 0) {
      if (item.sources.every((source) => legacy25MapIds.has(source.mapId))) {
        if (maxLevel > legacy25MaxLevel) legacy25MaxLevel = maxLevel;
      }
    }
  }

  if (!Number.isFinite(currentSeason10NMinLevel)) return null;
  if (currentSeason10NMinLevel <= legacy25MaxLevel) return null;
  return currentSeason10NMinLevel;
}

/**
 * 构建当前赛季防误伤保护上下文：
 * 1. 凡是挂在「未勾选的当前赛季副本」上的物品，不随历史老本连带导出（保护探幽宝藏·洛阳等无品级跨本物品）；
 * 2. 若当前赛季 10 人普通秘境未被勾选，所有品级 >= 当赛季 10 人装品级门槛的装备（覆盖武林通鉴老本及家园本同步掉落的当赛季装备）也不随老本导出。
 */
export function buildCurrentSeasonProtection(
  maps: readonly Pick<CatalogMap, 'mapId' | 'expansion' | 'difficulty'>[],
  items: readonly Pick<CatalogItem, 'category' | 'itemLevel' | 'itemLevelMin' | 'itemLevelMax' | 'sources'>[],
  client: 'std' | 'origin',
  selectedMaps: ReadonlySet<number>,
  selectedBosses: ReadonlySet<string>,
): CurrentSeasonProtection {
  const currentSeason = getCurrentSeasonGroup(maps, client);
  const seasonMaps = currentSeason.maps ?? [];
  const currentSeasonMapIds = new Set(seasonMaps.map((map) => map.mapId));
  const currentSeason10NMapIds = new Set(
    seasonMaps
      .filter((map) => classifyMapDifficulty(map.difficulty) === '10-normal')
      .map((map) => map.mapId),
  );

  let hasSelectedCurrentSeason10N = false;
  for (const mapId of currentSeason10NMapIds) {
    if (selectedMaps.has(mapId)) {
      hasSelectedCurrentSeason10N = true;
      break;
    }
  }
  if (!hasSelectedCurrentSeason10N && currentSeason10NMapIds.size > 0) {
    for (const bossKey of selectedBosses) {
      const mapId = Number(bossKey.split(':')[0]);
      if (currentSeason10NMapIds.has(mapId)) {
        hasSelectedCurrentSeason10N = true;
        break;
      }
    }
  }

  const protectedEquipLevelThreshold = hasSelectedCurrentSeason10N
    ? null
    : getCurrentSeasonEquipLevelThreshold(maps, items, client);

  return {
    currentSeasonId: currentSeason.id,
    currentSeasonMapIds,
    protectedEquipLevelThreshold,
    selectedMaps,
    selectedBosses,
  };
}

function currentSeasonDifficultyTier(difficulty: string): number {
  const groupId = classifyMapDifficulty(difficulty);
  if (groupId === 'five') return 1;
  if (groupId === '10-normal' || groupId === '10-hero' || groupId === '10-challenge') return 2;
  if (groupId === '25-normal') return 3;
  if (groupId === '25-hero') return 4;
  if (groupId === '25-challenge') return 5;
  return 0;
}

/**
 * 判断某件非自定义物品是否应受「未勾选当前赛季」防误伤保护（不随老本导出或被老本预设误标）。
 */
export function isProtectedByUncheckedCurrentSeason(
  item: Pick<CatalogItem, 'category' | 'itemLevel' | 'itemLevelMin' | 'itemLevelMax' | 'sources'>,
  protection: CurrentSeasonProtection,
): boolean {
  if (!item.sources || item.sources.length === 0) return false;

  let hasSelectedCurrentSeasonSource = false;
  let hasUnselectedCurrentSeasonSource = false;
  let maxSelectedCurrentTier = -1;
  let maxUnselectedCurrentTier = -1;

  for (const source of item.sources) {
    if (!protection.currentSeasonMapIds.has(source.mapId)) continue;
    const isSelected = protection.selectedMaps.has(source.mapId)
      || protection.selectedBosses.has(`${source.mapId}:${encodeURIComponent(source.bossName)}`);
    const tier = currentSeasonDifficultyTier(source.difficulty);
    if (isSelected) {
      hasSelectedCurrentSeasonSource = true;
      if (tier > maxSelectedCurrentTier) maxSelectedCurrentTier = tier;
    } else {
      hasUnselectedCurrentSeasonSource = true;
      if (tier > maxUnselectedCurrentTier) maxUnselectedCurrentTier = tier;
    }
  }

  // 用户已显式勾选了该物品所在的当前赛季副本/Boss：
  // 但若它是同时挂在「未勾选的更高难度当前赛季团本」里的穿插装备（如 10 人洛阳穿插 25 人普通 1110 装），仍予以保护
  if (hasSelectedCurrentSeasonSource) {
    if (item.category === 'equipment' && maxUnselectedCurrentTier > maxSelectedCurrentTier) {
      return true;
    }
    return false;
  }

  // 规则 1：该物品同时掉落于未勾选的当前赛季副本（保护 10 人洛阳同名装备、探幽宝藏·洛阳等）
  if (hasUnselectedCurrentSeasonSource) return true;

  // 规则 2：未勾选当前赛季 10 人普通秘境时，按品级门槛拦截武林通鉴老本同步掉落的当赛季装备（如 965 品）
  if (item.category === 'equipment' && protection.protectedEquipLevelThreshold !== null) {
    const level = item.itemLevelMax ?? item.itemLevel ?? item.itemLevelMin;
    if (typeof level === 'number' && Number.isFinite(level) && level >= protection.protectedEquipLevelThreshold) {
      return true;
    }
  }

  return false;
}
