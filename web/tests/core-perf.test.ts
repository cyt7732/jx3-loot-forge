import { afterEach, describe, expect, it, vi } from 'vitest';
import * as levelsModule from '../src/catalog/levels';
import { buildExportBatch, buildExportFile, type ExportFileKind, type NamedState } from '../src/config/exporter';
import { parseManagedConfig } from '../src/config/importer';
import { CUSTOM_SCOPE_ID, DEFAULT_FILTERS, DEFAULT_PROTECTED_ITEMS, DEFAULT_SELL_ITEMS } from '../src/domain/constants';
import * as stateModule from '../src/domain/state';
import {
  compareCodePoints,
  createCategoryActionRules,
  createEquipmentBulkRules,
  createInitialWorkspace,
  normalizeItemName,
} from '../src/domain/state';
import type { CatalogItem, CatalogMap, CatalogSnapshot, Workspace } from '../src/domain/types';
import * as wizardModule from '../src/domain/wizard';
import {
  buildWizardWorkspaceResult,
  createDefaultWizardAnswers,
  getWizardExamples,
} from '../src/domain/wizard';
import * as gbkModule from '../src/encoding/gbk';
import { decodeGbk } from '../src/encoding/gbk';
import { DEFAULT_WORKSPACE_UI, validateWorkspace } from '../src/storage/workspace';
import * as displayModule from '../src/ui/display';

function referenceCompareCodePoints(a: string, b: string): number {
  const aPoints = [...a].map((value) => value.codePointAt(0) ?? 0);
  const bPoints = [...b].map((value) => value.codePointAt(0) ?? 0);
  const length = Math.min(aPoints.length, bPoints.length);
  for (let index = 0; index < length; index += 1) {
    if (aPoints[index] !== bPoints[index]) return aPoints[index] - bPoints[index];
  }
  return aPoints.length - bPoints.length;
}

function createSyntheticSnapshot(): CatalogSnapshot {
  const maps: CatalogMap[] = [
    {
      mapId: 101,
      name: '冷龙峰',
      expansion: '横刀断浪',
      difficulty: '25人英雄',
      bossNames: ['首领甲'],
      itemIds: ['旧本装备A', '旧本牌子B', '旧本0金装备C', '炎枪重黎', '旧本配方D'],
    },
    {
      mapId: 102,
      name: '天龙寺',
      expansion: '丝路风语',
      difficulty: '5人英雄',
      bossNames: ['首领乙'],
      itemIds: ['旧五人装备E', '旧五人宠物F', '旧本跨季965装'],
    },
    {
      mapId: 201,
      name: '当季五人本',
      expansion: '苍生铸世',
      difficulty: '5人普通',
      bossNames: ['首领丙'],
      itemIds: ['当季五人材料G'],
    },
    {
      mapId: 202,
      name: '洛阳之战',
      expansion: '苍生铸世',
      difficulty: '10人普通',
      bossNames: ['首领丁'],
      itemIds: ['当季10人装备H', '当季25人穿插装I', '探幽宝藏·洛阳'],
    },
    {
      mapId: 203,
      name: '洛阳之战',
      expansion: '苍生铸世',
      difficulty: '25人普通',
      bossNames: ['首领丁'],
      itemIds: ['当季25人穿插装I', '当季25人专属装J'],
    },
  ];

  const items: CatalogItem[] = [
    {
      id: '旧本装备A',
      name: '旧本装备A',
      category: 'equipment',
      itemLevel: 700,
      sources: [{ mapId: 101, mapName: '冷龙峰', expansion: '横刀断浪', difficulty: '25人英雄', bossName: '首领甲' }],
    },
    {
      id: '旧本牌子B',
      name: '旧本牌子B',
      category: 'equipmentExchange',
      sources: [{ mapId: 101, mapName: '冷龙峰', expansion: '横刀断浪', difficulty: '25人英雄', bossName: '首领甲' }],
    },
    {
      id: '旧本0金装备C',
      name: '旧本0金装备C',
      category: 'equipment',
      itemLevel: 680,
      hasZeroPriceVariant: true,
      sources: [{ mapId: 101, mapName: '冷龙峰', expansion: '横刀断浪', difficulty: '25人英雄', bossName: '首领甲' }],
    },
    {
      id: '旧本跨季965装',
      name: '旧本跨季965装',
      category: 'equipment',
      itemLevel: 965,
      sources: [{ mapId: 102, mapName: '天龙寺', expansion: '丝路风语', difficulty: '5人英雄', bossName: '首领乙' }],
    },
    {
      id: '炎枪重黎',
      name: '炎枪重黎',
      category: 'specialWeapon',
      sources: [{ mapId: 101, mapName: '冷龙峰', expansion: '横刀断浪', difficulty: '25人英雄', bossName: '首领甲' }],
    },
    {
      id: '旧本配方D',
      name: '旧本配方D',
      category: 'recipe',
      sources: [{ mapId: 101, mapName: '冷龙峰', expansion: '横刀断浪', difficulty: '25人英雄', bossName: '首领甲' }],
    },
    {
      id: '旧五人装备E',
      name: '旧五人装备E',
      category: 'equipment',
      itemLevel: 650,
      sources: [{ mapId: 102, mapName: '天龙寺', expansion: '丝路风语', difficulty: '5人英雄', bossName: '首领乙' }],
    },
    {
      id: '旧五人宠物F',
      name: '旧五人宠物F',
      category: 'pet',
      sources: [{ mapId: 102, mapName: '天龙寺', expansion: '丝路风语', difficulty: '5人英雄', bossName: '首领乙' }],
    },
    {
      id: '当季五人材料G',
      name: '当季五人材料G',
      category: 'material',
      sources: [{ mapId: 201, mapName: '当季五人本', expansion: '苍生铸世', difficulty: '5人普通', bossName: '首领丙' }],
    },
    {
      id: '当季10人装备H',
      name: '当季10人装备H',
      category: 'equipment',
      itemLevel: 965,
      hasZeroPriceVariant: true,
      sources: [{ mapId: 202, mapName: '洛阳之战', expansion: '苍生铸世', difficulty: '10人普通', bossName: '首领丁' }],
    },
    {
      id: '当季25人穿插装I',
      name: '当季25人穿插装I',
      category: 'equipment',
      itemLevel: 1110,
      sources: [
        { mapId: 202, mapName: '洛阳之战', expansion: '苍生铸世', difficulty: '10人普通', bossName: '首领丁' },
        { mapId: 203, mapName: '洛阳之战', expansion: '苍生铸世', difficulty: '25人普通', bossName: '首领丁' },
      ],
    },
    {
      id: '探幽宝藏·洛阳',
      name: '探幽宝藏·洛阳',
      category: 'other',
      sources: [
        { mapId: 101, mapName: '冷龙峰', expansion: '横刀断浪', difficulty: '25人英雄', bossName: '首领甲' },
        { mapId: 202, mapName: '洛阳之战', expansion: '苍生铸世', difficulty: '10人普通', bossName: '首领丁' },
      ],
    },
    {
      id: '当季25人专属装J',
      name: '当季25人专属装J',
      category: 'equipment',
      itemLevel: 1110,
      sources: [{ mapId: 203, mapName: '洛阳之战', expansion: '苍生铸世', difficulty: '25人普通', bossName: '首领丁' }],
    },
  ];

  return {
    schemaVersion: 1,
    client: 'std',
    catalogVersion: 'data.旗舰_苍生铸世_v1_261226',
    generatedAt: '2026-12-26T00:00:00.000Z',
    contentHash: 'synthetic-hash',
    source: 'synthetic',
    stats: {
      maps: maps.length,
      bosses: 5,
      drops: items.length,
      uniqueItems: items.length,
    },
    maps,
    items,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('compareCodePoints zero-allocation equivalence', () => {
  const corpus = [
    '',
    'a',
    'ab',
    'abc',
    'b',
    'A',
    '0',
    '水长生 ·雪银莲',
    '水长生·雪银莲',
    '金红狩命',
    '金红狩命·鸿',
    '炎枪重黎',
    '『剑网3掉落工坊』',
    '\uD7FF',
    '\uE000',
    '\uFEFF',
    '\uFF00',
    '\uFFFF',
    '\uD83D\uDE00', // 😀 U+1F600 (> U+FFFF)
    '\uD83D\uDE01', // 😁 U+1F601
    '\uD83D\uDE00a',
    '\uD83D\uDE00b',
    '\uD83D\uDE00\uD83D\uDE00',
    '\uD840\uDC00', // 𠀀 U+20000 (CJK Ext B)
    '\uD840\uDC00\uD840\uDC01',
    '剑\uD83D\uDE00三',
    '剑\uD83D\uDE01三',
    '剑\uFF01三',
    '\uD83D', // lone high surrogate
    '\uDE00', // lone low surrogate
    '\uD83Da', // lone high surrogate followed by BMP
    '\uD83Db',
  ];

  it('matches the reference code-point ordering for every pair including surrogate pairs and lone surrogates', () => {
    for (const a of corpus) {
      for (const b of corpus) {
        const actual = compareCodePoints(a, b);
        const expected = referenceCompareCodePoints(a, b);
        expect(Math.sign(actual)).toBe(Math.sign(expected));
      }
    }

    // Crucial surrogate-pair check: U+1F600 must sort AFTER U+FF00 (opposite of UTF-16 code unit order)
    expect(compareCodePoints('\uD83D\uDE00', '\uFF00')).toBeGreaterThan(0);
    expect(compareCodePoints('\uD840\uDC00', '\uFFFF')).toBeGreaterThan(0);
    expect(compareCodePoints('\uD83D', '\uD83D\uDE00')).toBeLessThan(0);
  });

  it('produces the exact same sorted sequence as the reference comparator', () => {
    const shuffled = [...corpus].reverse();
    const sortedActual = [...shuffled].sort(compareCodePoints);
    const sortedExpected = [...shuffled].sort(referenceCompareCodePoints);
    expect(sortedActual).toEqual(sortedExpected);
  });
});

describe('validateWorkspace static defaults without createInitialWorkspace overhead', () => {
  it('exposes frozen DEFAULT_WORKSPACE_UI with expected defaults', () => {
    expect(Object.isFrozen(DEFAULT_WORKSPACE_UI)).toBe(true);
    expect(DEFAULT_WORKSPACE_UI).toEqual({
      bulkPanelOpen: true,
      sidebarCollapsed: false,
      skipZeroPriceAutoSell: false,
    });
  });

  it('never calls createInitialWorkspace during validateWorkspace for full, partial, or legacy payloads', () => {
    const fullWorkspace = createInitialWorkspace('test-cat', new Date('2026-12-26T00:00:00Z'));
    const spy = vi.spyOn(stateModule, 'createInitialWorkspace');

    const validatedFull = validateWorkspace(fullWorkspace, 'test-cat');
    expect(validatedFull.filters).toEqual(DEFAULT_FILTERS);
    expect(validatedFull.ui).toEqual(DEFAULT_WORKSPACE_UI);

    const legacyMinimal = {
      schemaVersion: 1,
      itemStates: [['测试物品', { skipLoot: true, autoSell: false, protect: false }]],
      customItems: [],
    };
    const validatedLegacy = validateWorkspace(legacyMinimal, 'test-cat');
    expect(validatedLegacy.filters).toEqual(DEFAULT_FILTERS);
    expect(validatedLegacy.ui).toEqual(DEFAULT_WORKSPACE_UI);
    expect(validatedLegacy.selectedMapIds).toEqual([CUSTOM_SCOPE_ID]);

    const partialFiltersAndUi = {
      ...legacyMinimal,
      filters: { query: '玄晶' },
      ui: { sidebarCollapsed: true },
    };
    const validatedPartial = validateWorkspace(partialFiltersAndUi, 'test-cat');
    expect(validatedPartial.filters).toEqual({ ...DEFAULT_FILTERS, query: '玄晶' });
    expect(validatedPartial.ui).toEqual({
      bulkPanelOpen: true,
      sidebarCollapsed: true,
      skipZeroPriceAutoSell: false,
    });

    expect(spy).not.toHaveBeenCalled();
  });

  it('returns fresh mutable filters and ui objects without polluting frozen defaults', () => {
    const first = validateWorkspace({ schemaVersion: 1, itemStates: [], customItems: [] }, 'test-cat');
    first.filters.categories.push('equipment');
    first.filters.qualities.push(5);
    first.filters.slots.push('帽子');
    first.ui.bulkPanelOpen = false;
    first.ui.sidebarCollapsed = true;
    first.ui.skipZeroPriceAutoSell = true;

    const second = validateWorkspace({ schemaVersion: 1, itemStates: [], customItems: [] }, 'test-cat');
    expect(second.filters).toEqual(DEFAULT_FILTERS);
    expect(second.ui).toEqual(DEFAULT_WORKSPACE_UI);
    expect(DEFAULT_FILTERS.categories).toEqual([]);
    expect(DEFAULT_WORKSPACE_UI.bulkPanelOpen).toBe(true);
  });
});

describe('buildExportFile on-demand single-target export', () => {
  const sampleStates: NamedState[] = [
    { name: '跳过拾取A', state: { skipLoot: true, autoSell: false, protect: false } },
    { name: '跳过兼出售B', state: { skipLoot: true, autoSell: true, protect: false } },
    { name: '自动出售C', state: { skipLoot: false, autoSell: true, protect: false } },
    { name: '水长生 ·雪银莲', state: { skipLoot: false, autoSell: false, protect: true } },
    { name: '无操作项D', state: { skipLoot: false, autoSell: false, protect: false } },
  ];
  const fixedDate = new Date('2026-12-26T04:30:15Z');

  it.each<ExportFileKind>(['combined', 'pickup', 'sell'])(
    'matches buildExportBatch().%s byte-for-byte while invoking encodeGbk only once',
    (kind) => {
      const batch = buildExportBatch(sampleStates, fixedDate);
      const encodeSpy = vi.spyOn(gbkModule, 'encodeGbk');

      const single = buildExportFile(sampleStates, kind, fixedDate);
      expect(encodeSpy).toHaveBeenCalledTimes(1);
      expect(single.fingerprint).toBe(batch.fingerprint);
      expect(single.timestamp).toBe(batch.timestamp);
      expect(single.file.filename).toBe(batch[kind].filename);
      expect(single.file.text).toBe(batch[kind].text);
      expect(Array.from(single.file.bytes)).toEqual(Array.from(batch[kind].bytes));
      expect(decodeGbk(single.file.bytes)).toBe(single.file.text);
    },
  );

  it('isolates pickup and sell payloads cleanly and handles empty state arrays', () => {
    const pickup = buildExportFile(sampleStates, 'pickup', fixedDate);
    expect(pickup.file.text).toContain('跳过拾取A');
    expect(pickup.file.text).not.toContain('自动出售C');
    expect(pickup.file.text).not.toContain('水长生 ·雪银莲');

    const sell = buildExportFile(sampleStates, 'sell', fixedDate);
    expect(sell.file.text).toContain('自动出售C');
    expect(sell.file.text).toContain('水长生 ·雪银莲');
    expect(sell.file.text).not.toContain('跳过拾取A');

    const emptyCombined = buildExportFile([], 'combined', fixedDate);
    const parsed = parseManagedConfig(emptyCombined.file.text);
    expect(parsed.skipLoot).toEqual([]);
    expect(parsed.autoSell).toEqual([]);
    expect(parsed.protect).toEqual([]);
    expect(parsed.declared.has('protect')).toBe(true);
  });

  it('validates every input state regardless of requested export kind', () => {
    const invalidStates: NamedState[] = [
      { name: '冲突项', state: { skipLoot: false, autoSell: true, protect: true } },
    ];
    expect(() => buildExportFile(invalidStates, 'pickup', fixedDate)).toThrow(/不能同时开启/u);
    expect(() => buildExportFile(invalidStates, 'sell', fixedDate)).toThrow(/不能同时开启/u);
    expect(() => buildExportFile(invalidStates, 'combined', fixedDate)).toThrow(/不能同时开启/u);
  });
});

describe('buildWizardWorkspaceResult & getWizardExamples performance and parity', () => {
  it('avoids calling getCurrentSeasonEquipLevelThreshold directly in buildWizardWorkspaceResult and getWizardExamples', () => {
    const snapshot = createSyntheticSnapshot();
    const baseWs = createInitialWorkspace(snapshot.catalogVersion, new Date('2026-12-26T00:00:00Z'));
    const answers = createDefaultWizardAnswers(snapshot.maps, snapshot.items, 'std');

    const thresholdSpy = vi.spyOn(levelsModule, 'getCurrentSeasonEquipLevelThreshold');
    const protectionSpy = vi.spyOn(levelsModule, 'buildCurrentSeasonProtection');

    const result = buildWizardWorkspaceResult(baseWs, snapshot, 'std', answers, new Date('2026-12-26T01:00:00Z'));
    // buildWizardWorkspaceResult 不再先调 getWizardScopeContext 触发重复的品级门槛扫描
    expect(thresholdSpy).not.toHaveBeenCalled();
    expect(protectionSpy).toHaveBeenCalledTimes(1);

    // 核心业务断言：保护跨季 965 装与当季跨本宝箱，放行老本普通装备与 0 金装备，保留默认卖店项
    const exportMap = new Map(result.exportNamedStates.map((entry) => [entry.name, entry.state]));
    expect(exportMap.get('旧本装备A')).toEqual({ skipLoot: false, autoSell: true, protect: false });
    expect(exportMap.get('旧本0金装备C')).toEqual({ skipLoot: false, autoSell: true, protect: false });
    expect(exportMap.get('旧本牌子B')).toEqual({ skipLoot: true, autoSell: false, protect: false });
    expect(exportMap.get('旧五人宠物F')).toEqual({ skipLoot: false, autoSell: false, protect: true });
    expect(exportMap.has('旧本跨季965装')).toBe(false);
    expect(exportMap.has('探幽宝藏·洛阳')).toBe(false);
    expect(result.summary.protectedCurrentSeasonCount).toBe(2);
    expect(result.summary.clearedDefaultProtectedCount).toBe(DEFAULT_PROTECTED_ITEMS.length);
    expect(result.summary.defaultSellMiscCount).toBe(DEFAULT_SELL_ITEMS.length);

    thresholdSpy.mockClear();
    const examples = getWizardExamples(snapshot, 'std');
    expect(thresholdSpy).not.toHaveBeenCalled();
    expect(examples.legacyRaids).toContain('冷龙峰');
    expect(examples.zeroPriceEquip).toContain('旧本0金装备C');
    expect(examples.byCategory.pet).toContain('旧五人宠物F');
  });

  it('preserves user custom items, skips 0-price equipment, and protects 25N-shared gear when 10N is enabled', () => {
    const snapshot = createSyntheticSnapshot();
    const baseWs = createInitialWorkspace(snapshot.catalogVersion, new Date('2026-12-26T00:00:00Z'));
    const customName = '手工自定义珍藏';
    const wsWithCustom: Workspace = {
      ...baseWs,
      customItems: [
        ...baseWs.customItems,
        {
          id: normalizeItemName(customName),
          name: customName,
          category: 'other',
          createdAt: '2026-12-26T00:00:00.000Z',
        },
      ],
      customOverrides: [...baseWs.customOverrides, normalizeItemName(customName)],
      itemStates: [
        ...baseWs.itemStates,
        [normalizeItemName(customName), { skipLoot: false, autoSell: false, protect: true }],
      ],
    };

    const answers = createDefaultWizardAnswers(snapshot.maps, snapshot.items, 'std');
    answers.includeCurrent10N = true;
    answers.skipZeroPriceAutoSell = true;
    answers.keepDefaultSellMisc = false;

    const result = buildWizardWorkspaceResult(wsWithCustom, snapshot, 'std', answers, new Date('2026-12-26T01:00:00Z'));
    const exportMap = new Map(result.exportNamedStates.map((entry) => [entry.name, entry.state]));

    expect(result.summary.retainedUserCustomCount).toBe(1);
    expect(result.summary.defaultSellMiscCount).toBe(0);
    expect(result.summary.zeroPriceSkippedCount).toBe(2); // 旧本0金装备C + 当季10人装备H
    expect(exportMap.get(customName)).toEqual({ skipLoot: false, autoSell: false, protect: true });
    expect(exportMap.has('旧本0金装备C')).toBe(false);
    expect(exportMap.has('当季10人装备H')).toBe(false);
    expect(exportMap.has('当季25人穿插装I')).toBe(false);
    expect(exportMap.get('旧本装备A')).toEqual({ skipLoot: false, autoSell: true, protect: false });
  });
});

describe('cleaned exports and backward compatibility', () => {
  it('retains createEquipmentBulkRules (used by LootForgeApp) with exact parity to createCategoryActionRules', () => {
    for (const disposition of ['autoSell', 'protect', 'none'] as const) {
      expect(createEquipmentBulkRules(disposition)).toEqual(createCategoryActionRules('equipment', disposition));
    }
  });

  it('removes unused WIZARD_CORE_CATEGORIES and itemMetaText exports', () => {
    expect('WIZARD_CORE_CATEGORIES' in wizardModule).toBe(false);
    expect('itemMetaText' in displayModule).toBe(false);
    expect(displayModule.itemMetaParts({ subtype: '长兵', itemLevel: 965 })).toEqual({
      type: '长兵',
      qualityLevel: '965',
    });
  });
});
