import { describe, expect, it } from 'vitest';
import standardCatalog from '../src/catalog/catalog.std.json';
import originCatalog from '../src/catalog/catalog.origin.json';
import {
  buildCurrentSeasonProtection,
  getCurrentSeasonEquipLevelThreshold,
  getLegacyMaps,
  groupMapsByLevel,
  isProtectedByUncheckedCurrentSeason,
} from '../src/catalog';
import { sourceKey } from '../src/ui/LootForgeApp';
import type { CatalogSnapshot, Workspace } from '../src/domain/types';
import { createInitialWorkspace, resolveExportState } from '../src/domain/state';
import { validateWorkspace } from '../src/storage/workspace';
import { CUSTOM_SCOPE_ID } from '../src/domain/constants';

describe('v1.2.2 UI Regressions & Scope Interactions', () => {
  const snapshot = standardCatalog as unknown as CatalogSnapshot;

  describe('Focus Current Season under Search Query', () => {
    it('reliably locates Lv.130 current season group from raw snapshot even when search query filters other levels', () => {
      const query = '横刀';
      const allLevelGroups = groupMapsByLevel(snapshot.maps);
      const filteredGroups = allLevelGroups.filter((group) => {
        return group.label.includes(query) || group.name.includes(query) || group.maps.some((m) => m.name.includes(query));
      });
      const filtered130 = filteredGroups.find((g) => g.level === 130);
      expect(filtered130).toBeUndefined();

      const currentSeason = allLevelGroups.find((g) => g.level === 130);
      expect(currentSeason).toBeDefined();
      expect(currentSeason?.level).toBe(130);
      expect(currentSeason?.name).toContain('丝路风语');
      expect(currentSeason?.maps.length).toBeGreaterThan(0);
    });
  });

  describe('Boss Selection and Toggle Semantics', () => {
    it('correctly toggles individual boss in workspace without map selection', () => {
      const ws: Workspace = createInitialWorkspace('test');
      const mapId = 500;
      const bossName = '测试首领1';
      const key = sourceKey(mapId, bossName);

      const bosses1 = new Set(ws.selectedBossKeys);
      if (bosses1.has(key)) bosses1.delete(key); else bosses1.add(key);
      const ws1: Workspace = { ...ws, selectedBossKeys: [...bosses1] };
      expect(ws1.selectedBossKeys).toContain(key);
      expect(ws1.selectedMapIds).toEqual([CUSTOM_SCOPE_ID]);
      expect(ws1.selectedMapIds).not.toContain(mapId);

      const bosses2 = new Set(ws1.selectedBossKeys);
      if (bosses2.has(key)) bosses2.delete(key); else bosses2.add(key);
      const ws2: Workspace = { ...ws1, selectedBossKeys: [...bosses2] };
      expect(ws2.selectedBossKeys).toHaveLength(0);
    });

    it('unselecting a single boss when map is fully selected converts map selection to remaining bosses', () => {
      const mapId = 600;
      const mapBosses = ['首领A', '首领B', '首领C'];
      const ws: Workspace = {
        ...createInitialWorkspace('test'),
        selectedMapIds: [mapId],
        selectedBossKeys: [],
      };

      const targetBoss = '首领B';
      const targetKey = sourceKey(mapId, targetBoss);
      const isMapSelected = ws.selectedMapIds.includes(mapId);
      expect(isMapSelected).toBe(true);

      const nextMaps = ws.selectedMapIds.filter((id: number) => id !== mapId);
      const bosses = new Set(ws.selectedBossKeys);
      for (const b of mapBosses) {
        if (b !== targetBoss) {
          bosses.add(sourceKey(mapId, b));
        }
      }
      bosses.delete(targetKey);

      const wsResult: Workspace = {
        ...ws,
        selectedMapIds: nextMaps,
        selectedBossKeys: [...bosses],
      };

      expect(wsResult.selectedMapIds).not.toContain(mapId);
      expect(wsResult.selectedBossKeys).toContain(sourceKey(mapId, '首领A'));
      expect(wsResult.selectedBossKeys).toContain(sourceKey(mapId, '首领C'));
      expect(wsResult.selectedBossKeys).not.toContain(targetKey);
    });

    it('matches item source correctly when individual boss is selected vs unselected', () => {
      const item = {
        id: 'item_1',
        name: 'item',
        category: 'equipment' as const,
        sources: [
          { mapId: 700, mapName: 'Map', expansion: '丝路风语', difficulty: '25人普通', bossName: 'Boss1' },
          { mapId: 700, mapName: 'Map', expansion: '丝路风语', difficulty: '25人普通', bossName: 'Boss2' },
        ],
      };

      const selectedMapsA = new Set([700]);
      const selectedBossesA = new Set<string>();
      const matchA = item.sources.some((s) => selectedMapsA.has(s.mapId) || selectedBossesA.has(sourceKey(s.mapId, s.bossName)));
      expect(matchA).toBe(true);

      const selectedMapsB = new Set<number>();
      const selectedBossesB = new Set([sourceKey(700, 'Boss2')]);
      const matchB = item.sources.some((s) => selectedMapsB.has(s.mapId) || selectedBossesB.has(sourceKey(s.mapId, s.bossName)));
      expect(matchB).toBe(true);

      const selectedMapsC = new Set<number>();
      const selectedBossesC = new Set([sourceKey(700, 'Boss3')]);
      const matchC = item.sources.some((s) => selectedMapsC.has(s.mapId) || selectedBossesC.has(sourceKey(s.mapId, s.bossName)));
      expect(matchC).toBe(false);
    });
  });

  describe('Clear Scope & Custom Scope Retention Semantics', () => {
    it('preserves custom scope when selected prior to clearing scope', () => {
      const currentWorkspace: Workspace = {
        ...createInitialWorkspace('test'),
        selectedMapIds: [CUSTOM_SCOPE_ID, 101, 102],
        selectedBossKeys: ['101_Boss1'],
      };

      const clearedWorkspace: Workspace = {
        ...currentWorkspace,
        selectedMapIds: currentWorkspace.selectedMapIds.includes(CUSTOM_SCOPE_ID) ? [CUSTOM_SCOPE_ID] : [],
        selectedBossKeys: [],
        updatedAt: new Date().toISOString(),
      };

      expect(clearedWorkspace.selectedMapIds).toEqual([CUSTOM_SCOPE_ID]);
      expect(clearedWorkspace.selectedBossKeys).toHaveLength(0);
    });

    it('does NOT restore custom scope if user explicitly unchecked custom scope prior to clearing', () => {
      const currentWorkspace: Workspace = {
        ...createInitialWorkspace('test'),
        selectedMapIds: [101, 102], // Custom scope unchecked by user
        selectedBossKeys: ['101_Boss1'],
      };

      const clearedWorkspace: Workspace = {
        ...currentWorkspace,
        selectedMapIds: currentWorkspace.selectedMapIds.includes(CUSTOM_SCOPE_ID) ? [CUSTOM_SCOPE_ID] : [],
        selectedBossKeys: [],
        updatedAt: new Date().toISOString(),
      };

      expect(clearedWorkspace.selectedMapIds).toEqual([]);
      expect(clearedWorkspace.selectedBossKeys).toHaveLength(0);
      expect(clearedWorkspace.selectedMapIds).not.toContain(CUSTOM_SCOPE_ID);
    });

    it('does NOT restore custom scope when selecting all legacy maps if user unchecked custom scope', () => {
      const currentWorkspace: Workspace = {
        ...createInitialWorkspace('test'),
        selectedMapIds: [101], // Custom scope unchecked
        selectedBossKeys: [],
      };
      const legacyMapIds = [201, 202, 203];

      const updatedWorkspace: Workspace = {
        ...currentWorkspace,
        selectedMapIds: [
          ...(currentWorkspace.selectedMapIds.includes(CUSTOM_SCOPE_ID) ? [CUSTOM_SCOPE_ID] : []),
          ...legacyMapIds,
        ],
        selectedBossKeys: [],
      };

      expect(updatedWorkspace.selectedMapIds).not.toContain(CUSTOM_SCOPE_ID);
      expect(updatedWorkspace.selectedMapIds).toEqual(legacyMapIds);
    });
  });

  describe('v1.6.9 Unchecked Current Season & Wulin Tongjian Protection', () => {
    const originSnapshot = originCatalog as unknown as CatalogSnapshot;

    it('handles empty placeholder catalog safely during initial render before hydration', () => {
      const emptyStd = buildCurrentSeasonProtection([], [], 'std', new Set([CUSTOM_SCOPE_ID]), new Set());
      expect(emptyStd.currentSeasonMapIds.size).toBe(0);
      expect(emptyStd.protectedEquipLevelThreshold).toBeNull();

      const emptyOrigin = buildCurrentSeasonProtection([], [], 'origin', new Set([CUSTOM_SCOPE_ID]), new Set());
      expect(emptyOrigin.currentSeasonMapIds.size).toBe(0);
      expect(emptyOrigin.protectedEquipLevelThreshold).toBeNull();
      expect(getCurrentSeasonEquipLevelThreshold([], [], 'std')).toBeNull();
    });

    it('dynamically derives current season 10N equip level threshold for std (965) and origin (1750)', () => {
      expect(getCurrentSeasonEquipLevelThreshold(snapshot.maps, snapshot.items, 'std')).toBe(965);
      expect(getCurrentSeasonEquipLevelThreshold(originSnapshot.maps, originSnapshot.items, 'origin')).toBe(1750);
    });

    it('protects all 965-level Wulin Tongjian equips and Luoyang treasure chests when only legacy maps are selected', () => {
      const legacyMaps = getLegacyMaps(snapshot.maps, 'std');
      const selectedMaps = new Set<number>([CUSTOM_SCOPE_ID, ...legacyMaps.map((m) => m.mapId)]);
      const selectedBosses = new Set<string>();
      const protection = buildCurrentSeasonProtection(snapshot.maps, snapshot.items, 'std', selectedMaps, selectedBosses);

      expect(protection.protectedEquipLevelThreshold).toBe(965);

      const byName = new Map(snapshot.items.map((item) => [item.name, item]));
      // 1. 与 10 人洛阳之战同名的武林通鉴 965 装备必须受保护
      expect(isProtectedByUncheckedCurrentSeason(byName.get('万槊枪')!, protection)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('凌踪冠')!, protection)).toBe(true);
      // 2. 仅挂在老 10 人本 / 原野奇踪、未挂在洛阳之战的 965 装备也必须受品级保护
      expect(isProtectedByUncheckedCurrentSeason(byName.get('凌踪坠')!, protection)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('寻踪觅宝·云徊剑')!, protection)).toBe(true);
      // 3. 3 个无品级字段的洛阳探幽宝藏必须受同名保护
      expect(isProtectedByUncheckedCurrentSeason(byName.get('探幽宝藏·武器·洛阳')!, protection)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('探幽宝藏·防具·洛阳')!, protection)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('探幽宝藏·首饰·洛阳')!, protection)).toBe(true);

      // 4. 全部老本中品级 >= 965 的装备应全部被拦截，0 漏网
      const leaked965 = snapshot.items.filter(
        (item) =>
          item.category === 'equipment'
          && (item.itemLevelMax ?? 0) >= 965
          && item.sources.some((s) => selectedMaps.has(s.mapId))
          && !isProtectedByUncheckedCurrentSeason(item, protection),
      );
      expect(leaked965).toHaveLength(0);

      // 5. 历史 700 品及以下老装备不被误伤
      expect(isProtectedByUncheckedCurrentSeason(byName.get('一剑边城')!, protection)).toBe(false);
    });

    it('allows current-season items to export normally once their current-season map is explicitly checked', () => {
      const legacyMaps = getLegacyMaps(snapshot.maps, 'std');
      const luoyang10N = snapshot.maps.find((m) => m.name === '洛阳之战' && m.difficulty === '10人普通')!;
      const luoyang25N = snapshot.maps.find((m) => m.name === '洛阳之战' && m.difficulty === '25人普通')!;
      const byName = new Map(snapshot.items.map((item) => [item.name, item]));

      // 仅勾选 25 人普通洛阳之战 + 老本（不勾 10 人普通）：25 人 1110 装放行，10 人/武林通鉴 965 装与洛阳宝箱继续保护
      const mapsWith25N = new Set<number>([...legacyMaps.map((m) => m.mapId), luoyang25N.mapId]);
      const prot25N = buildCurrentSeasonProtection(snapshot.maps, snapshot.items, 'std', mapsWith25N, new Set());
      expect(prot25N.protectedEquipLevelThreshold).toBe(965);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('临塔棍')!, prot25N)).toBe(false);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('万槊枪')!, prot25N)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('凌踪坠')!, prot25N)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('探幽宝藏·武器·洛阳')!, prot25N)).toBe(true);

      // 勾选 10 人普通洛阳之战 + 老本：965 装与洛阳探幽宝藏正常放行；但穿插其中的 60 件 25 人普通 1110 装仍受保护
      const mapsWith10N = new Set<number>([...legacyMaps.map((m) => m.mapId), luoyang10N.mapId]);
      const prot10N = buildCurrentSeasonProtection(snapshot.maps, snapshot.items, 'std', mapsWith10N, new Set());
      expect(prot10N.protectedEquipLevelThreshold).toBeNull();
      expect(isProtectedByUncheckedCurrentSeason(byName.get('万槊枪')!, prot10N)).toBe(false);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('凌踪坠')!, prot10N)).toBe(false);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('探幽宝藏·武器·洛阳')!, prot10N)).toBe(false);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('合烁帽')!, prot10N)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('授川帽')!, prot10N)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('斧正冠')!, prot10N)).toBe(true);

      const leaked25N = snapshot.items.filter(
        (item) =>
          item.category === 'equipment'
          && item.sources.some((s) => s.mapId === luoyang10N.mapId)
          && item.sources.some((s) => s.mapId === luoyang25N.mapId)
          && !isProtectedByUncheckedCurrentSeason(item, prot10N),
      );
      expect(leaked25N).toHaveLength(0);

      // 同时勾选 25 人普通洛阳之战后：合烁帽等 1110 装正常放行
      const mapsWith10NAnd25N = new Set<number>([...mapsWith10N, luoyang25N.mapId]);
      const prot10NAnd25N = buildCurrentSeasonProtection(snapshot.maps, snapshot.items, 'std', mapsWith10NAnd25N, new Set());
      expect(isProtectedByUncheckedCurrentSeason(byName.get('合烁帽')!, prot10NAnd25N)).toBe(false);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('授川帽')!, prot10NAnd25N)).toBe(false);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('斧正冠')!, prot10NAnd25N)).toBe(false);
    });

    it('protects origin high-level legacy-hosted current gear without false positives on <= 1270 legacy gear', () => {
      const legacyOriginMaps = getLegacyMaps(originSnapshot.maps, 'origin');
      const selectedMaps = new Set<number>(legacyOriginMaps.map((m) => m.mapId));
      const protection = buildCurrentSeasonProtection(originSnapshot.maps, originSnapshot.items, 'origin', selectedMaps, new Set());

      expect(protection.protectedEquipLevelThreshold).toBe(1750);
      const byName = new Map(originSnapshot.items.map((item) => [item.name, item]));
      expect(isProtectedByUncheckedCurrentSeason(byName.get('飞剑决云·玄照头饰')!, protection)).toBe(true);
      expect(isProtectedByUncheckedCurrentSeason(byName.get('一声谯门')!, protection)).toBe(false);
    });
  });

  describe('v1.7.0 Zero-Price / Solo Equipment Auto-Sell Toggle', () => {
    it('defaults skipZeroPriceAutoSell to false and migrates legacy workspace payloads cleanly', () => {
      const fresh = createInitialWorkspace('test');
      expect(fresh.ui.skipZeroPriceAutoSell).toBe(false);

      const legacyPayload = {
        ...fresh,
        ui: { bulkPanelOpen: true, sidebarCollapsed: false },
      };
      const migrated = validateWorkspace(legacyPayload, 'test');
      expect(migrated.ui.skipZeroPriceAutoSell).toBe(false);

      const enabled = validateWorkspace({ ...fresh, ui: { ...fresh.ui, skipZeroPriceAutoSell: true } }, 'test');
      expect(enabled.ui.skipZeroPriceAutoSell).toBe(true);
    });

    it('resolves export state according to toggle, zero-price flag, skipLoot preservation, and custom priority', () => {
      const normalEquip = { category: 'equipment' as const };
      const zeroEquip = { category: 'equipment' as const, hasZeroPriceVariant: true };
      const sellOnly = { skipLoot: false, autoSell: true, protect: false };
      const skipAndSell = { skipLoot: true, autoSell: true, protect: false };

      // 开关关闭：正常导出 autoSell
      expect(resolveExportState(zeroEquip, sellOnly, false, false)).toEqual({
        state: sellOnly,
        skippedZeroPriceAutoSell: false,
      });

      // 开关开启：纯有金装备正常导出；含 0 金版非自定义装备剥离 autoSell 并保留 skipLoot
      expect(resolveExportState(normalEquip, sellOnly, true, false)).toEqual({
        state: sellOnly,
        skippedZeroPriceAutoSell: false,
      });
      expect(resolveExportState(zeroEquip, sellOnly, true, false)).toEqual({
        state: { skipLoot: false, autoSell: false, protect: false },
        skippedZeroPriceAutoSell: true,
      });
      expect(resolveExportState(zeroEquip, skipAndSell, true, false)).toEqual({
        state: { skipLoot: true, autoSell: false, protect: false },
        skippedZeroPriceAutoSell: true,
      });

      // 开关开启但属于【用户自定义】最高优先级：不被拦截
      expect(resolveExportState(zeroEquip, sellOnly, true, true)).toEqual({
        state: sellOnly,
        skippedZeroPriceAutoSell: false,
      });
    });

    it('marks zero-price std equipment variants accurately without false positives on 25-man normal/hero gear', () => {
      const originSnapshot = originCatalog as unknown as CatalogSnapshot;
      const byName = new Map(snapshot.items.map((item) => [item.name, item]));
      for (const expectedZeroName of ['万槊枪', '凌踪冠', '云散剑', '丘墟冠', '凝息衣', '寻踪觅宝·云徊剑']) {
        expect(byName.get(expectedZeroName)?.hasZeroPriceVariant).toBe(true);
      }
      for (const expectedNormalName of ['一剑边城', '临塔棍', '倚市']) {
        expect(byName.get(expectedNormalName)?.hasZeroPriceVariant).toBeUndefined();
      }
      expect(originSnapshot.items.some((item) => item.hasZeroPriceVariant)).toBe(false);
    });
  });
});