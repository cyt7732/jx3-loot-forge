import type { CatalogItemSource, ItemCategory } from '../domain/types';

/**
 * 唯一一份物品分类实现（分类器核心）。
 *
 * 设计要点：本模块**不直接读取 JSON 规则**，而是由调用方注入 `ClassificationRules`。
 * 这样同一份逻辑可以被三种运行环境复用：
 *  - 前端运行时：`classification.ts` 用 Vite 的 JSON import 注入；
 *  - 爬虫脚本：`crawl-catalog.mjs` 用 `readFileSync` 注入；
 *  - 重分类脚本：`reclassify-catalog.mjs` 用 `readFileSync` 注入。
 * （Node ESM 对裸 JSON import 需要 import attribute，故不能写在核心模块里。）
 */

/** 分类结果来源。 */
export type ClassificationSource =
  | 'metadata'
  | 'type-label'
  | 'type-label-other-rule'
  | 'type-label-missing-fallback'
  | 'name-fallback'
  | 'unknown';

export type ClassificationInput = {
  name: string;
  /** 上游原始 TypeLabel；刻意不在此归一化。 */
  typeLabels?: readonly string[];
  isEquip?: boolean;
  slot?: string;
  slots?: readonly string[];
  /** 上游客户端底层表来源（weapon / armor / trinket / other）。 */
  itemSource?: CatalogItemSource;
  /** 上游客户端底层 Genre（仅 Source=other 有效）。 */
  itemGenre?: number;
  /** 上游客户端底层 SubType。 */
  itemSubType?: number;
  /** 上游任务物品标记。 */
  isQuest?: boolean;
  /** 上游结构化字段：拍卖/装备大类（1 武器、6 包裹、7 秘笈、8 配方、9 药品食物、10 材料、12 书籍、13 附魔、15 宝石、21 家具、22 外观…）。 */
  aucGenre?: number;
  /** 上游结构化字段：AucGenre 下的子类序数。 */
  aucSubType?: number;
};

export type ClassificationResult = {
  category: ItemCategory;
  classification: ClassificationSource;
  /** 展示用类型（部位名 / 兵器名 / 宠物 …）。 */
  subtype?: string;
  /** 原始标签副本，便于调用方持久化为 `typeLabels`。 */
  typeLabels: string[];
};

type TrinketRuleEntry = {
  category: ItemCategory;
  slot?: string;
  subtype?: string;
};

type GenreRuleEntry = {
  category: ItemCategory;
  subtype?: string;
};

export type ClassificationRules = {
  otherTypeLabel: string;
  armorSubTypeSlots?: Record<string, string>;
  weaponSubTypeSlots?: Record<string, string>;
  weaponSubTypeLabels?: Record<string, string>;
  trinketSubTypes?: Record<string, TrinketRuleEntry>;
  otherGenreCategories?: Record<string, GenreRuleEntry>;
  /** AucGenre → 分类。 */
  aucGenreCategories?: Record<string, ItemCategory>;
  /** AucGenre → slot；或 AucGenre → { AucSubType → slot }。 */
  aucGenreSlots?: Record<string, string | Record<string, string>>;
  /** slot → 中文部位名，用于把结构化字段翻译成展示类型。 */
  slotLabels?: Record<string, string>;
  primaryTypeLabels: Partial<Record<ItemCategory, readonly string[]>>;
  /**
   * TypeLabel 后缀 → 分类。用于上游用「门派秘笈」「各类配方」等前缀变体表达同一类物品的场景，
   * 不必逐条枚举（如 万花秘笈 / 铸造配方 / 缝纫配方 …）。
   */
  typeLabelSuffixCategories?: Record<string, ItemCategory>;
  secondaryRules: {
    /** 部位词 → 标准部位名；用于「名称里带部位」但无其它证据的兑换牌。 */
    partTokenLabels?: Record<string, string>;
    currencyItemNames?: readonly string[];
    specialWeaponNames: readonly string[];
    specialWeaponPrefixes?: readonly string[];
    bigEnchantPrefixes?: readonly string[];
    nameSuffixes: {
      bigIron: string;
      smallIron: string;
    };
    equipmentExchangePrefixes: readonly string[];
    schools: readonly string[];
    equipmentPartTokens: readonly string[];
  };
};

/** 分类本身无法给出类型时，按大类补一个稳定的展示类型。 */
const CATEGORY_DEFAULT_SUBTYPE: Partial<Record<ItemCategory, string>> = {
  pet: '宠物',
  specialWeapon: '特效武器',
  bigEnchant: '大附魔',
  task: '任务物品',
  companion: '侠客养成',
};

/** 从 AucGenre / AucSubType 解析 slot；缺失或不认识时返回 undefined。 */
export function slotFromAucGenre(
  rules: ClassificationRules,
  aucGenre?: number,
  aucSubType?: number,
): string | undefined {
  if (aucGenre === undefined || aucGenre === null) return undefined;
  const genreEntry = rules.aucGenreSlots?.[String(aucGenre)];
  if (!genreEntry) return undefined;
  if (typeof genreEntry === 'string') return genreEntry;
  if (aucSubType === undefined || aucSubType === null) return undefined;
  return genreEntry[String(aucSubType)];
}

/**
 * 统一从元数据解析装备槽位（非装备返回 undefined）：
 * 优先客户端底层 Source + SubType，缺失时回退 AucGenre + AucSubType。
 */
export function slotFromMetadata(
  rules: ClassificationRules,
  input: Pick<ClassificationInput, 'isEquip' | 'itemSource' | 'itemSubType' | 'aucGenre' | 'aucSubType'>,
): string | undefined {
  if (input.isEquip !== true) return undefined;
  const subKey = input.itemSubType !== undefined && input.itemSubType !== null ? String(input.itemSubType) : undefined;
  if (subKey !== undefined) {
    if (input.itemSource === 'armor') {
      const slot = rules.armorSubTypeSlots?.[subKey];
      if (slot) return slot;
    } else if (input.itemSource === 'weapon') {
      const slot = rules.weaponSubTypeSlots?.[subKey];
      if (slot) return slot;
    } else if (input.itemSource === 'trinket') {
      const slot = rules.trinketSubTypes?.[subKey]?.slot;
      if (slot) return slot;
    }
  }
  return slotFromAucGenre(rules, input.aucGenre, input.aucSubType);
}

export function createClassifier(rules: ClassificationRules) {
  const specialWeaponSet = new Set(rules.secondaryRules.specialWeaponNames);
  const currencyItemSet = new Set(rules.secondaryRules.currencyItemNames ?? []);
  const specialWeaponPrefixes = rules.secondaryRules.specialWeaponPrefixes ?? [];
  const bigEnchantPrefixes = rules.secondaryRules.bigEnchantPrefixes ?? [];
  const partTokens = [...rules.secondaryRules.equipmentPartTokens].sort((left, right) => right.length - left.length);

  function endsWithEquipmentPart(value: string): string | undefined {
    return partTokens.find((token) => value.endsWith(token));
  }

  function isSetAndSchoolName(name: string): boolean {
    const parts = name.split('·');
    if (parts.length < 2) return false;
    const school = parts.at(-1);
    if (!school || !rules.secondaryRules.schools.includes(school)) return false;
    const setAndPart = parts.slice(0, -1).join('·');
    return setAndPart.length > 0 && endsWithEquipmentPart(setAndPart) !== undefined;
  }

  function hasEquipmentPartSegment(name: string): boolean {
    return name.split('·').some((part) => endsWithEquipmentPart(part) !== undefined);
  }

  /** 结构化字段 → 展示类型（部位名）。 */
  function subtypeFromAucGenre(input: ClassificationInput): string | undefined {
    const slot = slotFromAucGenre(rules, input.aucGenre, input.aucSubType);
    if (!slot) return undefined;
    return rules.slotLabels?.[slot];
  }

  /** 名称部位词 → 展示类型（仅用于无标签兑换牌）。 */
  function subtypeFromNameParts(name: string): string | undefined {
    const tokenLabels = rules.secondaryRules.partTokenLabels;
    if (!tokenLabels) return undefined;
    for (const segment of name.split('·')) {
      const token = partTokens.find((candidate) => segment.endsWith(candidate) && tokenLabels[candidate]);
      if (token) return tokenLabels[token];
    }
    return undefined;
  }

  return function classifyItem(input: ClassificationInput): ClassificationResult {
    const typeLabels = [...(input.typeLabels ?? [])];
    const normalizedName = input.name.normalize('NFC').trim();
    const meaningfulLabels = [...new Set(
      typeLabels.filter((label) => label && label.trim().length > 0 && label !== rules.otherTypeLabel),
    )];
    // 多个不同的有效标签意味着「同名物品跨来源类型不一致」，此时不给类型，避免任意挑一个误导展示。
    const explicitSubtype = meaningfulLabels.length === 1 ? meaningfulLabels[0] : undefined;
    const isExactlyOther = typeLabels.length === 1 && typeLabels[0] === rules.otherTypeLabel;
    const isMissingTypeLabel = typeLabels.length === 0 || typeLabels.every((label) => label.trim().length === 0);
    const hasAmbiguousLabels = meaningfulLabels.length > 1;

    const resolveSubtype = (category: ItemCategory, fallbackSubtype?: string): string | undefined => {
      if (hasAmbiguousLabels) return undefined;
      return explicitSubtype
        ?? fallbackSubtype
        ?? subtypeFromAucGenre(input)
        ?? (category === 'equipmentExchange' ? subtypeFromNameParts(normalizedName) : undefined)
        ?? CATEGORY_DEFAULT_SUBTYPE[category];
    };

    const finish = (
      category: ItemCategory,
      classification: ClassificationSource,
      fallbackSubtype?: string,
    ): ClassificationResult => {
      const subtype = resolveSubtype(category, fallbackSubtype);
      return { category, classification, ...(subtype ? { subtype } : {}), typeLabels };
    };

    // 1. 精确白名单层（API 无统一区分字段：特效武器及其升级道具 / 货币数值道具）。
    if (
      specialWeaponSet.has(normalizedName)
      || specialWeaponPrefixes.some((prefix) => normalizedName.startsWith(prefix))
    ) {
      const classification: ClassificationSource = explicitSubtype
        ? 'type-label'
        : isExactlyOther
          ? 'type-label-other-rule'
          : isMissingTypeLabel
            ? 'type-label-missing-fallback'
            : 'type-label';
      return finish('specialWeapon', classification);
    }

    if (currencyItemSet.has(normalizedName)) {
      const classification: ClassificationSource = explicitSubtype
        ? 'type-label'
        : isExactlyOther
          ? 'type-label-other-rule'
          : isMissingTypeLabel
            ? 'type-label-missing-fallback'
            : 'type-label';
      return finish('currency', classification);
    }

    // 2. 客户端底层结构字段层（itemSource 存在时最权威，不怕新门派武器/新本挂件缺失 TypeLabel）。
    const subKey = input.itemSubType !== undefined && input.itemSubType !== null ? String(input.itemSubType) : undefined;
    if (input.itemSource === 'weapon') {
      const fallback = (subKey !== undefined ? rules.weaponSubTypeLabels?.[subKey] : undefined) ?? '武器';
      return finish('equipment', 'metadata', fallback);
    }
    if (input.itemSource === 'armor') {
      const slot = subKey !== undefined ? rules.armorSubTypeSlots?.[subKey] : undefined;
      const fallback = slot ? rules.slotLabels?.[slot] : undefined;
      return finish('equipment', 'metadata', fallback);
    }
    if (input.itemSource === 'trinket') {
      const entry = subKey !== undefined ? rules.trinketSubTypes?.[subKey] : undefined;
      if (entry) return finish(entry.category, 'metadata', entry.subtype);
    }
    if (input.itemSource === 'other') {
      if (input.isQuest === true || input.itemGenre === 2) {
        return finish('task', 'metadata', '任务物品');
      }
      if (input.itemGenre === 24 && input.itemSubType === 2) {
        return finish('companion', 'metadata', '侠客养成');
      }
      if (input.itemGenre !== undefined && input.itemGenre !== null) {
        const genreEntry = rules.otherGenreCategories?.[String(input.itemGenre)];
        if (genreEntry) return finish(genreEntry.category, 'metadata', genreEntry.subtype);
      }
      if (input.itemSubType === 6 && input.itemGenre !== 14) {
        return finish('equipmentExchange', 'metadata', subtypeFromNameParts(normalizedName));
      }
      if (input.aucGenre !== undefined && input.aucGenre !== null) {
        const genreCategory = rules.aucGenreCategories?.[String(input.aucGenre)];
        if (genreCategory) return finish(genreCategory, 'metadata');
      }
    }

    // 3. TypeLabel 主映射与后缀回退层（兼容无 itemSource 的旧快照与直接按标签调用）。
    for (const typeLabel of typeLabels) {
      if (!typeLabel || typeLabel === rules.otherTypeLabel) continue;
      for (const [category, labels] of Object.entries(rules.primaryTypeLabels)) {
        if (labels?.includes(typeLabel)) {
          return { category: category as ItemCategory, classification: 'type-label', subtype: typeLabel, typeLabels };
        }
      }
      for (const [suffix, category] of Object.entries(rules.typeLabelSuffixCategories ?? {})) {
        if (typeLabel.endsWith(suffix)) {
          return { category, classification: 'type-label', subtype: typeLabel, typeLabels };
        }
      }
    }

    // 无 itemSource 且存在非「其他」非空的未知标签：不套用名称兜底规则，直接判未分类。
    if (!input.itemSource && !isExactlyOther && !isMissingTypeLabel) {
      return { category: 'unknown', classification: 'unknown', typeLabels };
    }

    // 4. 最小名称规则兜底层（仅服务缺失标签或「其他」哨兵）。
    if (isExactlyOther || isMissingTypeLabel) {
      const source: ClassificationSource = isExactlyOther ? 'type-label-other-rule' : 'type-label-missing-fallback';

      if (!input.itemSource && input.aucGenre !== undefined && input.aucGenre !== null) {
        const genreCategory = rules.aucGenreCategories?.[String(input.aucGenre)];
        if (genreCategory) return finish(genreCategory, source);
      }

      if (normalizedName.endsWith(rules.secondaryRules.nameSuffixes.bigIron)) return finish('bigIron', source);
      if (normalizedName.endsWith(rules.secondaryRules.nameSuffixes.smallIron)) return finish('smallIron', source);
      if (bigEnchantPrefixes.some((prefix) => normalizedName.startsWith(prefix))) return finish('bigEnchant', source);
      if (rules.secondaryRules.equipmentExchangePrefixes.some((prefix) => normalizedName.startsWith(prefix))) {
        return finish('equipmentExchange', source);
      }
      if (isSetAndSchoolName(normalizedName) || hasEquipmentPartSegment(normalizedName)) {
        return finish('equipmentExchange', source);
      }

      if (isExactlyOther) return finish('specialDrop', 'type-label-other-rule');
      return { category: 'unknown', classification: 'type-label-missing-fallback', typeLabels };
    }

    return { category: 'unknown', classification: 'unknown', typeLabels };
  };
}

export type Classifier = ReturnType<typeof createClassifier>;
