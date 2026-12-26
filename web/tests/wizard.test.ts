import { describe, expect, it } from 'vitest';
import standardCatalog from '../src/catalog/catalog.std.json';
import originCatalog from '../src/catalog/catalog.origin.json';
import { hydrateCatalogSnapshot } from '../src/catalog';
import { buildExportBatch } from '../src/config/exporter';
import { CUSTOM_SCOPE_ID, DEFAULT_PROTECTED_ITEMS, DEFAULT_SELL_ITEMS } from '../src/domain/constants';
import { createInitialWorkspace, normalizeItemName } from '../src/domain/state';
import type { Workspace } from '../src/domain/types';
import {
  WIZARD_CATEGORY_LABELS,
  WIZARD_MISC_CATEGORY_ORDER,
  buildWizardWorkspaceResult,
  createDefaultWizardAnswers,
  getWizardExamples,
  getWizardScopeContext,
  resolveWizardSelectedMapIds,
} from '../src/domain/wizard';
import { validateWorkspace } from '../src/storage/workspace';

const stdSnapshot = hydrateCatalogSnapshot(standardCatalog);
const originSnapshot = hydrateCatalogSnapshot(originCatalog);

describe('Setup Wizard domain logic', () => {
  it('computes default legacy scope and applies current-season protection for std and origin', () => {
    const stdCtx = getWizardScopeContext(stdSnapshot.maps, stdSnapshot.items, 'std');
    expect(stdCtx.hasZeroPriceItems).toBe(true);
    expect(stdCtx.equipLevelThreshold).toBe(965);
    expect(stdCtx.current10NMaps.map((m) => m.name)).toContain('洛阳之战');

    const stdAnswers = createDefaultWizardAnswers(stdSnapshot.maps, stdSnapshot.items, 'std');
    const stdWs = createInitialWorkspace(stdSnapshot.catalogVersion);
    const stdResult = buildWizardWorkspaceResult(stdWs, stdSnapshot, 'std', stdAnswers);

    expect(stdResult.summary.selectedMapCount).toBe(stdCtx.legacyRaidMaps.length + stdCtx.legacyFiveMaps.length);
    expect(stdResult.summary.protectedCurrentSeasonCount).toBeGreaterThan(0);
    expect(stdResult.summary.clearedDefaultProtectedCount).toBe(DEFAULT_PROTECTED_ITEMS.length);
    expect(stdResult.summary.defaultSellMiscCount).toBe(DEFAULT_SELL_ITEMS.length);

    // 965 装与洛阳宝箱必须受到保护，不得出现在导出自动出售名单中
    const stdExportByName = new Map(stdResult.exportNamedStates.map((entry) => [entry.name, entry.state]));
    expect(stdExportByName.has('万槊枪')).toBe(false);
    expect(stdExportByName.has('凌踪坠')).toBe(false);
    expect(stdExportByName.has('探幽宝藏·武器·洛阳')).toBe(false);

    // 缘起端无 0 金变体数据，默认同样保护当赛季 1750+ 装
    const originCtx = getWizardScopeContext(originSnapshot.maps, originSnapshot.items, 'origin');
    expect(originCtx.hasZeroPriceItems).toBe(false);
    expect(originCtx.equipLevelThreshold).toBe(1750);
    expect(originCtx.current10NMaps.length).toBeGreaterThan(1);

    const originAnswers = createDefaultWizardAnswers(originSnapshot.maps, originSnapshot.items, 'origin');
    const originWs = createInitialWorkspace(originSnapshot.catalogVersion);
    const originResult = buildWizardWorkspaceResult(originWs, originSnapshot, 'origin', originAnswers);
    const originExportByName = new Map(originResult.exportNamedStates.map((entry) => [entry.name, entry.state]));
    expect(originExportByName.has('飞剑决云·玄照头饰')).toBe(false);
  });

  it('filters 4 orthogonal dungeon buckets independently', () => {
    const ctx = getWizardScopeContext(stdSnapshot.maps, stdSnapshot.items, 'std');
    const base = createDefaultWizardAnswers(stdSnapshot.maps, stdSnapshot.items, 'std');

    const noneIds = resolveWizardSelectedMapIds(stdSnapshot.maps, 'std', {
      ...base,
      includeLegacyRaids: false,
      includeLegacyFiveMan: false,
      includeCurrentFiveMan: false,
      includeCurrent10N: false,
    });
    const onlyLegacyRaids = resolveWizardSelectedMapIds(stdSnapshot.maps, 'std', {
      ...base,
      includeLegacyRaids: true,
      includeLegacyFiveMan: false,
      includeCurrentFiveMan: false,
      includeCurrent10N: false,
    });
    const onlyLegacyFive = resolveWizardSelectedMapIds(stdSnapshot.maps, 'std', {
      ...base,
      includeLegacyRaids: false,
      includeLegacyFiveMan: true,
      includeCurrentFiveMan: false,
      includeCurrent10N: false,
    });
    const onlyCurrentFive = resolveWizardSelectedMapIds(stdSnapshot.maps, 'std', {
      ...base,
      includeLegacyRaids: false,
      includeLegacyFiveMan: false,
      includeCurrentFiveMan: true,
      includeCurrent10N: false,
    });
    const legacyAndAllFive = resolveWizardSelectedMapIds(stdSnapshot.maps, 'std', {
      ...base,
      includeLegacyRaids: true,
      includeLegacyFiveMan: true,
      includeCurrentFiveMan: true,
      includeCurrent10N: false,
    });

    expect(noneIds).toHaveLength(0);
    expect(onlyLegacyRaids.length).toBe(ctx.legacyRaidMaps.length);
    expect(onlyLegacyFive.length).toBe(ctx.legacyFiveMaps.length);
    expect(onlyCurrentFive.length).toBe(ctx.currentFiveMaps.length);
    expect(legacyAndAllFive.length).toBe(ctx.legacyRaidMaps.length + ctx.legacyFiveMaps.length + ctx.currentFiveMaps.length);
  });

  it('supports toggling current-season 10N maps individually (origin multi-map and std single map)', () => {
    const originCtx = getWizardScopeContext(originSnapshot.maps, originSnapshot.items, 'origin');
    const first10N = originCtx.current10NMaps[0];
    const second10N = originCtx.current10NMaps[1];

    const answers = createDefaultWizardAnswers(originSnapshot.maps, originSnapshot.items, 'origin');
    answers.includeLegacyRaids = false;
    answers.includeLegacyFiveMan = false;
    answers.includeCurrentFiveMan = false;
    answers.includeCurrent10N = true;
    answers.selectedCurrent10NMapIds = [first10N.mapId];

    const selectedIds = resolveWizardSelectedMapIds(originSnapshot.maps, 'origin', answers);
    expect(selectedIds).toEqual([first10N.mapId]);
    expect(selectedIds).not.toContain(second10N.mapId);
  });

  it('clears 21 default protected items while preserving user custom items, and toggles 19 default sell misc items', () => {
    const baseWs = createInitialWorkspace(stdSnapshot.catalogVersion);
    const userItemName = '我的珍藏手工物品';
    const wsWithUserItem: Workspace = {
      ...baseWs,
      customItems: [
        ...baseWs.customItems,
        {
          id: normalizeItemName(userItemName),
          name: userItemName,
          category: 'other',
          note: '手动添加',
          createdAt: new Date().toISOString(),
        },
      ],
      customOverrides: [...baseWs.customOverrides, normalizeItemName(userItemName)],
      itemStates: [
        ...baseWs.itemStates,
        [normalizeItemName(userItemName), { skipLoot: false, autoSell: false, protect: true }],
      ],
    };

    const answers = createDefaultWizardAnswers(stdSnapshot.maps, stdSnapshot.items, 'std');
    // 玩家明确选择：特效武器与特殊掉落全部自动出售，并且关闭默认杂物出售
    answers.categoryPolicies.specialWeapon = { skipLoot: false, disposition: 'autoSell' };
    answers.categoryPolicies.specialDrop = { skipLoot: false, disposition: 'autoSell' };
    answers.keepDefaultSellMisc = false;

    const result = buildWizardWorkspaceResult(wsWithUserItem, stdSnapshot, 'std', answers);

    expect(result.summary.retainedUserCustomCount).toBe(1);
    expect(result.summary.defaultSellMiscCount).toBe(0);
    expect(result.summary.clearedDefaultProtectedCount).toBe(DEFAULT_PROTECTED_ITEMS.length);

    // 个人手工添加物品完整保留
    expect(result.workspace.customItems.some((item) => item.id === normalizeItemName(userItemName))).toBe(true);
    const exportByName = new Map(result.exportNamedStates.map((entry) => [entry.name, entry.state]));
    expect(exportByName.get(userItemName)).toEqual({ skipLoot: false, autoSell: false, protect: true });

    // 目录内的原默认保护特效武器（如炎枪重黎）现在服从向导设为自动出售
    expect(exportByName.get('炎枪重黎')).toEqual({ skipLoot: false, autoSell: true, protect: false });
    // 非目录内的默认保护项（如麒王逐魂）不再残留
    expect(result.workspace.customItems.some((item) => item.id === normalizeItemName('麒王逐魂'))).toBe(false);
    expect(exportByName.has('麒王逐魂')).toBe(false);

    // 默认 19 项卖店杂物已被关闭
    expect(exportByName.has('金叶子')).toBe(false);
  });

  it('links skipZeroPriceAutoSell toggle accurately between summary, workspace, and exported list', () => {
    const baseWs = createInitialWorkspace(stdSnapshot.catalogVersion);
    const answers = createDefaultWizardAnswers(stdSnapshot.maps, stdSnapshot.items, 'std');
    answers.includeCurrent10N = true; // 放行 965 装以便测到 0 金变体
    answers.skipZeroPriceAutoSell = false;
    const sellAllResult = buildWizardWorkspaceResult(baseWs, stdSnapshot, 'std', answers);

    answers.skipZeroPriceAutoSell = true;
    const skipZeroResult = buildWizardWorkspaceResult(baseWs, stdSnapshot, 'std', answers);

    expect(skipZeroResult.workspace.ui.skipZeroPriceAutoSell).toBe(true);
    expect(skipZeroResult.summary.zeroPriceSkippedCount).toBeGreaterThan(0);
    expect(skipZeroResult.summary.autoSellCount).toBe(
      sellAllResult.summary.autoSellCount - skipZeroResult.summary.zeroPriceSkippedCount,
    );

    const exportByName = new Map(skipZeroResult.exportNamedStates.map((entry) => [entry.name, entry.state]));
    expect(exportByName.has('万槊枪')).toBe(false);
  });

  it('applies custom misc category policies and produces valid Workspace and GBK .us.jx3dat export', () => {
    const baseWs = createInitialWorkspace(stdSnapshot.catalogVersion);
    const answers = createDefaultWizardAnswers(stdSnapshot.maps, stdSnapshot.items, 'std');
    answers.categoryPolicies.recipe = { skipLoot: true, disposition: 'autoSell' };
    answers.categoryPolicies.bigEnchant = { skipLoot: false, disposition: 'protect' };

    const result = buildWizardWorkspaceResult(baseWs, stdSnapshot, 'std', answers);
    expect(result.workspace.selectedMapIds).toContain(CUSTOM_SCOPE_ID);

    // 通过工作区校验
    const validated = validateWorkspace(result.workspace, stdSnapshot.catalogVersion);
    expect(validated.itemStates.length).toBe(result.workspace.itemStates.length);

    // 检查杂项策略落盘
    const recipeItem = stdSnapshot.items.find((item) => item.category === 'recipe' && item.sources.some((s) => result.workspace.selectedMapIds.includes(s.mapId)));
    expect(recipeItem).toBeDefined();
    const exportByName = new Map(result.exportNamedStates.map((entry) => [entry.name, entry.state]));
    expect(exportByName.get(recipeItem!.name)).toEqual({ skipLoot: true, autoSell: true, protect: false });

    // 通过 GBK 导出编码校验
    const batch = buildExportBatch(result.exportNamedStates);
    expect(batch.combined.bytes.byteLength).toBeGreaterThan(0);
    expect(batch.combined.filename.endsWith('.us.jx3dat')).toBe(true);
  });

  it('returns only real existing maps and items in getWizardExamples for both clients', () => {
    for (const [client, snapshot] of [['std', stdSnapshot], ['origin', originSnapshot]] as const) {
      const examples = getWizardExamples(snapshot, client);
      const mapNames = new Set(snapshot.maps.map((m) => m.name));
      const itemNamesByCat = new Map<string, Set<string>>();
      for (const item of snapshot.items) {
        let set = itemNamesByCat.get(item.category);
        if (!set) {
          set = new Set<string>();
          itemNamesByCat.set(item.category, set);
        }
        set.add(item.name);
      }

      expect(examples.legacyRaids.length).toBeGreaterThan(0);
      expect(examples.legacyFiveMan.length).toBeGreaterThan(0);
      expect(examples.currentFiveMan.length).toBeGreaterThan(0);
      expect(examples.current10N.length).toBeGreaterThan(0);

      for (const name of [...examples.legacyRaids, ...examples.legacyFiveMan, ...examples.currentFiveMan, ...examples.current10N]) {
        expect(mapNames.has(name)).toBe(true);
      }

      if (client === 'std') {
        expect(examples.zeroPriceEquip.length).toBeGreaterThan(0);
        const zeroNames = new Set(snapshot.items.filter((i) => i.hasZeroPriceVariant).map((i) => i.name));
        for (const name of examples.zeroPriceEquip) expect(zeroNames.has(name)).toBe(true);
      } else {
        expect(examples.zeroPriceEquip).toHaveLength(0);
      }

      for (const [cat, names] of Object.entries(examples.byCategory)) {
        const set = itemNamesByCat.get(cat);
        for (const name of names) {
          expect(set?.has(name)).toBe(true);
        }
      }
    }
  });

  it('displays bigIron as 玄晶 and orders 玄晶, 小铁, 宠物 together at top of misc categories', () => {
    expect(WIZARD_CATEGORY_LABELS.bigIron).toBe('玄晶');
    expect(WIZARD_MISC_CATEGORY_ORDER.slice(0, 3)).toEqual(['bigIron', 'smallIron', 'pet']);
  });

  it('protects 25N-shared 1110 gear when only current 10N is enabled and clears skipZeroPriceAutoSell when equipment is not autoSell', () => {
    const baseWs = createInitialWorkspace(stdSnapshot.catalogVersion);
    const answers = createDefaultWizardAnswers(stdSnapshot.maps, stdSnapshot.items, 'std');
    answers.includeCurrent10N = true;
    const result10N = buildWizardWorkspaceResult(baseWs, stdSnapshot, 'std', answers);
    const exportMap10N = new Map(result10N.exportNamedStates.map((entry) => [entry.name, entry.state]));

    // 965 装正常放行，但穿插其中的 25 人普通 1110 装（如合烁帽）必须受保护
    expect(exportMap10N.has('万槊枪')).toBe(true);
    expect(exportMap10N.has('合烁帽')).toBe(false);
    expect(exportMap10N.has('授川帽')).toBe(false);
    expect(exportMap10N.has('斧正冠')).toBe(false);

    // 装备策略改为跳过拾取或不处理时，skipZeroPriceAutoSell 必须自动归零
    const skipEquipAnswers = createDefaultWizardAnswers(stdSnapshot.maps, stdSnapshot.items, 'std');
    skipEquipAnswers.skipZeroPriceAutoSell = true;
    skipEquipAnswers.categoryPolicies.equipment = { skipLoot: true, disposition: 'none' };
    const skipResult = buildWizardWorkspaceResult(baseWs, stdSnapshot, 'std', skipEquipAnswers);
    expect(skipResult.workspace.ui.skipZeroPriceAutoSell).toBe(false);
    expect(skipResult.summary.zeroPriceSkippedCount).toBe(0);
  });
});
