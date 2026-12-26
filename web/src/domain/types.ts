export type Client = 'std' | 'origin';

export type CatalogItemSource = 'weapon' | 'armor' | 'trinket' | 'other';

export type ItemCategory =
  | 'equipment'
  | 'equipmentExchange'
  | 'specialWeapon'
  | 'material'
  | 'specialDrop'
  | 'recipe'
  | 'furniture'
  | 'smallIron'
  | 'bigIron'
  | 'smallEnchant'
  | 'bigEnchant'
  | 'consumable'
  | 'task'
  | 'currency'
  | 'companion'
  | 'pet'
  | 'other'
  | 'unknown';

export type StateField = 'skipLoot' | 'autoSell' | 'protect';
export type RuleDirective = 'unchanged' | 'enable' | 'disable';

export type ItemState = {
  skipLoot: boolean;
  autoSell: boolean;
  protect: boolean;
};

export type CatalogSource = {
  mapId: number;
  mapName: string;
  expansion: string;
  difficulty: string;
  bossName: string;
};

export type CatalogItem = {
  id: string;
  name: string;
  category: ItemCategory;
  subtype?: string;
  typeLabels?: string[];
  quality?: number;
  qualityMin?: number;
  qualityMax?: number;
  itemLevel?: number;
  itemLevelMin?: number;
  itemLevelMax?: number;
  slot?: string;
  slots?: string[];
  /** 上游结构化字段：装备/拍卖大类（1 武器、2 投掷、3 防具、4 首饰、20 其他、22 宠物…）。 */
  aucGenre?: number;
  /** 上游结构化字段：AucGenre 下的子类序数。 */
  aucSubType?: number;
  /** 上游结构化字段：是否可装备。 */
  isEquip?: boolean;
  /** 上游客户端底层表来源（weapon / armor / trinket / other）。 */
  itemSource?: CatalogItemSource;
  /** 上游客户端底层 Genre（仅 Source=other 有效：2 任务、4 书籍、5 称号/脚印、7 大附魔、18 外装、20 家具、21 玩具、22 表情、24 侠客/数值…）。 */
  itemGenre?: number;
  /** 上游客户端底层 SubType（armor/weapon/trinket 槽位枚举，或 other 的子类型如 6=套装兑换牌）。 */
  itemSubType?: number;
  /** 上游任务物品标记（仅 true 时写入数据包）。 */
  isQuest?: boolean;
  /** 是否存在卖店 0 铜的单刷/拆解变体（仅 true 时写入数据包）。 */
  hasZeroPriceVariant?: boolean;
  classification?: 'metadata' | 'name-fallback' | 'type-label' | 'type-label-other-rule' | 'type-label-missing-fallback' | 'unknown';
  sources: CatalogSource[];
};

export type CatalogMap = {
  mapId: number;
  name: string;
  expansion: string;
  difficulty: string;
  bossNames: string[];
  itemIds: string[];
};

export type CatalogEraId = 'yu' | 'wei';

export type CatalogEra = {
  id: CatalogEraId;
  name: string;
  badge: string;
  description: string;
  order: number;
};

export type CatalogLevelGroupId =
  | 'yu-50'
  | 'lv-130'
  | 'lv-120'
  | 'lv-110'
  | 'lv-100'
  | 'lv-95'
  | 'lv-90'
  | 'lv-80'
  | 'lv-70'
  | 'unknown';

export type CatalogLevelGroup = {
  id: CatalogLevelGroupId;
  era: CatalogEraId | 'unknown';
  eraName: string;
  level: number | null;
  name: string;
  title: string;
  label: string;
  expansions: readonly string[];
};

export type CatalogDifficultyGroupId =
  | 'five'
  | '10-normal'
  | '10-hero'
  | '10-challenge'
  | '25-normal'
  | '25-hero'
  | '25-challenge'
  | 'other';

export type CatalogDifficultyGroup = {
  id: CatalogDifficultyGroupId;
  name: string;
  label: string;
  difficulties: readonly string[];
};

export type CatalogSnapshot = {
  schemaVersion: 1;
  client: Client;
  catalogVersion: string;
  generatedAt: string;
  contentHash: string;
  source: string;
  stats: {
    maps: number;
    bosses: number;
    drops: number;
    uniqueItems: number;
  };
  completeness?: {
    status: 'complete' | 'partial';
    expectedMapCount: number;
    fetchedMapCount: number;
    metadataMissing: number;
    metadataMismatch: number;
    failures: string[];
  };
  maps: CatalogMap[];
  items: CatalogItem[];
};

export type CustomItem = {
  id: string;
  name: string;
  createdAt: string;
  category?: ItemCategory;
  note?: string;
};

export type FavoriteScope = {
  id: string;
  name: string;
  mapIds: number[];
  bossKeys?: string[];
};

export type WorkspaceFilters = {
  query: string;
  categories: ItemCategory[];
  qualities: number[];
  slots: string[];
  itemLevelMin: number | null;
  itemLevelMax: number | null;
  stateView: 'all' | 'configured' | 'unconfigured' | 'protected';
};

export type WorkspaceV1 = {
  schemaVersion: 1;
  appVersion: string;
  catalogVersion: string;
  initializedAt: string;
  updatedAt: string;
  itemStates: Array<[string, ItemState]>;
  customItems: CustomItem[];
  customOverrides: string[];
  selectedMapIds: number[];
  selectedBossKeys: string[];
  /** @deprecated 历史兼容字段，当前 UI 已不再读写；保留以兼容旧版工作区备份导入，请勿删除。 */
  expandedGroups: string[];
  /** @deprecated 历史兼容字段，当前 UI 已不再读写；保留以兼容旧版工作区备份导入，请勿删除。 */
  favoriteScopes: FavoriteScope[];
  /** @deprecated 历史兼容字段，当前 UI 已不再读写；保留以兼容旧版工作区备份导入，请勿删除。 */
  filters: WorkspaceFilters;
  ui: {
    /** @deprecated 历史兼容字段，当前 UI 已不再读写；保留以兼容旧版工作区备份导入，请勿删除。 */
    bulkPanelOpen: boolean;
    /** @deprecated 历史兼容字段，当前 UI 已不再读写；保留以兼容旧版工作区备份导入，请勿删除。 */
    sidebarCollapsed: boolean;
    skipZeroPriceAutoSell?: boolean;
  };
};

export type Workspace = WorkspaceV1;

export type BatchActionType = 'autoSell' | 'protect' | 'none' | 'skipLoot' | 'unskipLoot' | 'clearAll';

export type BulkRuleSet = Record<ItemCategory, Record<StateField, RuleDirective>>;

export type StateChange = {
  id: string;
  name: string;
  before: ItemState;
  after: ItemState;
  reasons: string[];
};

export type BulkPreview = {
  changes: StateChange[];
  excludedCustom: number;
  conflictsResolved: number;
};

export type ImportMode = 'merge' | 'replace';

export type ParsedManagedConfig = {
  declared: Set<StateField>;
  skipLoot: string[];
  autoSell: string[];
  protect: string[];
  ignoredFields: string[];
};

export type ImportPreview = {
  mode: ImportMode;
  changes: StateChange[];
  unknownNames: string[];
  declared: StateField[];
  conflictsResolved: number;
};
