import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import standardCatalogRaw from '../src/catalog/catalog.std.json';
import originCatalogRaw from '../src/catalog/catalog.origin.json';
import {
  DIFFICULTY_GROUPS,
  ERA_DEFINITIONS,
  LEVEL_GROUPS,
  classifyMapDifficulty,
  compactCatalogSnapshot,
  decodeCatalogPayload,
  findLevelGroup,
  getCurrentSeasonGroup,
  getLegacyEquipment,
  getLegacyMaps,
  groupMapsByDifficulty,
  groupMapsByLevel,
  formatCatalogVersion,
  hydrateCatalogSnapshot,
  isLegacyLevelGroup,
} from '../src/catalog';
import {
  parseCatalogDataPack,
  selectCatalogSnapshot,
  validateCatalogSnapshot,
  type RawCatalogSnapshot,
} from '../src/storage/catalog';
import type { CatalogItem, CatalogMap, CatalogSnapshot } from '../src/domain/types';
import {
  compactSnapshotSources,
  computeSnapshotHash,
  resolveCatalogVersionTag,
} from '../scripts/lib/catalog-io.mjs';
import { APP_VERSION, DEFAULT_USER_AGENT, mapPool } from '../scripts/lib/http.mjs';

async function catalogFixture(overrides: Partial<CatalogSnapshot> = {}): Promise<CatalogSnapshot> {
  const snapshot: CatalogSnapshot = {
    schemaVersion: 1,
    client: 'std',
    catalogVersion: 'fixture',
    generatedAt: '2026-08-23T00:00:00.000Z',
    contentHash: '',
    source: 'fixture',
    stats: { maps: 1, bosses: 1, drops: 1, uniqueItems: 1 },
    completeness: {
      status: 'complete', expectedMapCount: 1, fetchedMapCount: 1,
      metadataMissing: 0, metadataMismatch: 0, failures: [],
    },
    maps: [{ mapId: 1, name: '副本', expansion: '版本', difficulty: '难度', bossNames: ['首领'], itemIds: ['物品'] }],
    items: [{ id: '物品', name: '物品', category: 'equipment', sources: [{ mapId: 1, mapName: '副本', expansion: '版本', difficulty: '难度', bossName: '首领' }] }],
    ...overrides,
  };
  const hashInput = JSON.stringify({ ...snapshot, catalogVersion: '', generatedAt: '', contentHash: '' });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hashInput));
  snapshot.contentHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return snapshot;
}

describe('catalog data-pack validation', () => {
  it('accepts a complete self-consistent snapshot with a stable content hash', async () => {
    const snapshot = await catalogFixture();
    await expect(validateCatalogSnapshot(snapshot)).resolves.toBe(snapshot);
    const recrawled = await catalogFixture({ generatedAt: '2026-08-24T00:00:00.000Z' });
    expect(recrawled.contentHash).toBe(snapshot.contentHash);
  });

  it('rejects a snapshot that claims complete while fetched maps or failures disagree', async () => {
    const partial = await catalogFixture({
      completeness: { status: 'complete', expectedMapCount: 2, fetchedMapCount: 1, metadataMissing: 0, metadataMismatch: 0, failures: ['MapID 2 failed'] },
    });
    await expect(validateCatalogSnapshot(partial)).rejects.toThrow('完整性');
  });

  it('rejects dangling map item references even when the hash is self-consistent', async () => {
    const dangling = await catalogFixture({
      maps: [{ mapId: 1, name: '副本', expansion: '版本', difficulty: '难度', bossNames: ['首领'], itemIds: ['不存在'] }],
    });
    await expect(validateCatalogSnapshot(dangling)).rejects.toThrow('不存在的物品');
  });

  it('accepts an origin snapshot when validating for the origin client', async () => {
    const snapshot = await catalogFixture({ client: 'origin', catalogVersion: 'data.缘起_剑胆琴心_v3_261105' });
    await expect(validateCatalogSnapshot(snapshot, 'origin')).resolves.toBe(snapshot);
    await expect(validateCatalogSnapshot(snapshot, 'std')).rejects.toThrow('不支持的数据包版本');
  });

  it('rejects a std snapshot when the origin client is expected', async () => {
    const snapshot = await catalogFixture();
    await expect(validateCatalogSnapshot(snapshot, 'origin')).rejects.toThrow('不支持的数据包版本');
  });

  it('rejects a data pack that belongs to the other client with a switch hint', async () => {
    const snapshot = await catalogFixture();
    const text = JSON.stringify(snapshot);
    await expect(parseCatalogDataPack(text, 'origin')).rejects.toThrow('请先切换到对应客户端再导入');
    await expect(parseCatalogDataPack(text, 'std')).resolves.toEqual(snapshot);
  });
});

describe('catalog version formatting', () => {
  it('keeps standardized data-pack names unchanged', () => {
    const version = 'data.旗舰_苍生铸世_v1_260930';
    expect(formatCatalogVersion(version, 'std')).toBe(version);
  });

  it('derives fallback names from the shared version rules', () => {
    expect(formatCatalogVersion('legacy-version', 'std', new Date('2026-10-31T00:00:00Z')))
      .toBe('data.旗舰_苍生铸世_v1_261031');
    expect(formatCatalogVersion('legacy-version', 'origin', new Date('2026-10-31T00:00:00Z')))
      .toBe('data.缘起_剑胆琴心_v3_261031');
  });
});

describe('embedded catalog payload decoding', () => {
  it('round-trips the gz+base64 payload emitted by build-offline.mjs', async () => {
    const json = JSON.stringify({ schemaVersion: 1, client: 'std', maps: [], items: [] });
    const embedded = `gz:${gzipSync(Buffer.from(json, 'utf8'), { level: 9 }).toString('base64')}`;
    await expect(decodeCatalogPayload(embedded)).resolves.toBe(json);
  });

  it('passes plain JSON through unchanged so legacy offline files keep working', async () => {
    const json = '{"schemaVersion":1}';
    await expect(decodeCatalogPayload(json)).resolves.toBe(json);
  });

  it('rejects a gz payload that is not valid base64 gzip', async () => {
    await expect(decodeCatalogPayload('gz:not-a-gzip-payload')).rejects.toThrow('解压失败');
  });
});

describe('catalog startup selection', () => {
  it('uses the embedded catalog when there is no override', async () => {
    const embedded = await catalogFixture();
    expect(selectCatalogSnapshot(embedded, null)).toEqual({ snapshot: embedded, usedOverride: false });
  });

  it('keeps an override with the same content hash', async () => {
    const embedded = await catalogFixture();
    const override = await catalogFixture({ generatedAt: 'invalid-date' });
    expect(override.contentHash).toBe(embedded.contentHash);
    expect(selectCatalogSnapshot(embedded, override)).toEqual({ snapshot: override, usedOverride: true });
  });

  it('rejects older or equally dated overrides with different content', async () => {
    const embedded = await catalogFixture({ generatedAt: '2026-08-24T00:00:00.000Z' });
    const older = await catalogFixture({ generatedAt: '2026-08-23T00:00:00.000Z', items: [{ id: '物品', name: '旧物品', category: 'equipment', sources: [{ mapId: 1, mapName: '副本', expansion: '版本', difficulty: '难度', bossName: '首领' }] }] });
    const sameTime = await catalogFixture({ generatedAt: embedded.generatedAt, items: [{ id: '物品', name: '同日物品', category: 'equipment', sources: [{ mapId: 1, mapName: '副本', expansion: '版本', difficulty: '难度', bossName: '首领' }] }] });
    expect(older.contentHash).not.toBe(embedded.contentHash);
    expect(sameTime.contentHash).not.toBe(embedded.contentHash);
    expect(selectCatalogSnapshot(embedded, older)).toEqual({ snapshot: embedded, usedOverride: false });
    expect(selectCatalogSnapshot(embedded, sameTime)).toEqual({ snapshot: embedded, usedOverride: false });
  });

  it('keeps an override with a later generated time', async () => {
    const embedded = await catalogFixture({ generatedAt: '2026-08-24T00:00:00.000Z' });
    const newer = await catalogFixture({ generatedAt: '2026-08-25T00:00:00.000Z', items: [{ id: '物品', name: '新物品', category: 'equipment', sources: [{ mapId: 1, mapName: '副本', expansion: '版本', difficulty: '难度', bossName: '首领' }] }] });
    expect(selectCatalogSnapshot(embedded, newer)).toEqual({ snapshot: newer, usedOverride: true });
  });

  it('treats missing or invalid dates as untrusted when hashes differ', async () => {
    const embedded = await catalogFixture({ generatedAt: '2026-08-24T00:00:00.000Z' });
    const invalid = await catalogFixture({ generatedAt: 'not-a-date', items: [{ id: '物品', name: '未知时间物品', category: 'equipment', sources: [{ mapId: 1, mapName: '副本', expansion: '版本', difficulty: '难度', bossName: '首领' }] }] });
    const missing = await catalogFixture({ generatedAt: '', items: [{ id: '物品', name: '无时间物品', category: 'equipment', sources: [{ mapId: 1, mapName: '副本', expansion: '版本', difficulty: '难度', bossName: '首领' }] }] });
    expect(selectCatalogSnapshot(embedded, invalid)).toEqual({ snapshot: embedded, usedOverride: false });
    expect(selectCatalogSnapshot(embedded, missing)).toEqual({ snapshot: embedded, usedOverride: false });
  });

  it('ignores a newer override that belongs to the other client', async () => {
    const embedded = await catalogFixture({ client: 'origin', generatedAt: '2026-08-24T00:00:00.000Z', catalogVersion: 'data.缘起_剑胆琴心_v3_261105' });
    const newerStd = await catalogFixture({ client: 'std', generatedAt: '2026-08-25T00:00:00.000Z', items: [{ id: '物品', name: '旗舰新物品', category: 'equipment', sources: [{ mapId: 1, mapName: '副本', expansion: '版本', difficulty: '难度', bossName: '首领' }] }] });
    expect(newerStd.contentHash).not.toBe(embedded.contentHash);
    expect(selectCatalogSnapshot(embedded, newerStd)).toEqual({ snapshot: embedded, usedOverride: false });
  });
});

function mapFixture(mapId: number, expansion: string, difficulty: string): CatalogMap {
  return { mapId, name: `副本${mapId}`, expansion, difficulty, bossNames: [], itemIds: [] };
}

describe('catalog level and difficulty grouping', () => {
  it('defines Yu Era and Wei Era correctly', () => {
    expect(ERA_DEFINITIONS.yu).toMatchObject({ id: 'yu', name: '鱼历', badge: '鱼历' });
    expect(ERA_DEFINITIONS.wei).toMatchObject({ id: 'wei', name: '炜历', badge: '炜历' });
  });

  it('keeps the level groups ordered chronologically with Yu and Wei eras', () => {
    expect(LEVEL_GROUPS.map((group) => ({ id: group.id, level: group.level, era: group.era }))).toEqual([
      { id: 'yu-50', level: 50, era: 'yu' },
      { id: 'lv-130', level: 130, era: 'wei' },
      { id: 'lv-120', level: 120, era: 'wei' },
      { id: 'lv-110', level: 110, era: 'wei' },
      { id: 'lv-100', level: 100, era: 'wei' },
      { id: 'lv-95', level: 95, era: 'wei' },
      { id: 'lv-90', level: 90, era: 'wei' },
      { id: 'lv-80', level: 80, era: 'wei' },
      { id: 'lv-70', level: 70, era: 'wei' },
    ]);

    expect(findLevelGroup('丝路风语').label).toBe('『丝路风语』（炜历 Lv.130）');
    expect(findLevelGroup('丝路风语').era).toBe('wei');
    expect(findLevelGroup('丝路风语').eraName).toBe('炜历');

    expect(findLevelGroup('风骨霸刀').level).toBe(95);
    expect(findLevelGroup('风骨霸刀').era).toBe('wei');
    expect(findLevelGroup('风骨霸刀').label).toBe('『剑胆琴心』（炜历 Lv.95）');

    expect(findLevelGroup('苍生铸世').era).toBe('yu');
    expect(findLevelGroup('苍生铸世').eraName).toBe('鱼历');
    expect(findLevelGroup('苍生铸世').label).toBe('『苍生铸世』（鱼历 Lv.50）');
    expect(findLevelGroup('鱼历50级').label).toBe('『苍生铸世』（鱼历 Lv.50）');
  });

  it('correctly determines current season and legacy maps without pure number bugs', () => {
    // 场景 1：当前数据包只有 130 级及以下炜历副本
    const weiMaps = [
      mapFixture(101, '丝路风语', '25人英雄'),
      mapFixture(102, '横刀断浪', '25人英雄'),
      mapFixture(103, '风起稻香', '5人普通'),
    ];
    const currentSeasonWei = getCurrentSeasonGroup(weiMaps);
    expect(currentSeasonWei.id).toBe('lv-130');
    expect(isLegacyLevelGroup(currentSeasonWei, currentSeasonWei.id)).toBe(false);

    const legacyMapsWei = getLegacyMaps(weiMaps);
    expect(legacyMapsWei.map((m) => m.mapId)).toEqual([102, 103]);

    // 场景 2：苍生铸世（鱼历 50 级）正式公测上线，作为当前活跃赛季
    const yuAndWeiMaps = [
      mapFixture(201, '苍生铸世', '25人英雄'),
      mapFixture(202, '苍生铸世', '5人普通'),
      mapFixture(203, '苍生铸世', '5人英雄'),
      mapFixture(101, '丝路风语', '25人英雄'),
      mapFixture(102, '横刀断浪', '25人英雄'),
    ];
    // 关键断言：当前赛季为苍生铸世（鱼历 50 级）
    const currentSeasonYu = getCurrentSeasonGroup(yuAndWeiMaps, 'std');
    expect(currentSeasonYu.id).toBe('yu-50');
    expect(currentSeasonYu.name).toBe('苍生铸世');

    // 关键断言：全选老本时，不选当前赛季（201, 202, 203），选中历史老本（101, 102）！
    const legacyMapsYu = getLegacyMaps(yuAndWeiMaps);
    expect(legacyMapsYu.map((m) => m.mapId)).toEqual([101, 102]);
  });

  it('correctly filters legacy equipment drops', () => {
    const maps = [
      mapFixture(101, '丝路风语', '25人英雄'),
      mapFixture(102, '横刀断浪', '25人英雄'),
    ];
    const items: CatalogItem[] = [
      { id: '130装备', name: '130装备', category: 'equipment', sources: [{ mapId: 101, mapName: '丝路本', expansion: '丝路风语', difficulty: '25人英雄', bossName: 'Boss' }] },
      { id: '120装备', name: '120装备', category: 'equipment', sources: [{ mapId: 102, mapName: '横刀本', expansion: '横刀断浪', difficulty: '25人英雄', bossName: 'Boss' }] },
      { id: '材料', name: '材料', category: 'material', sources: [{ mapId: 102, mapName: '横刀本', expansion: '横刀断浪', difficulty: '25人英雄', bossName: 'Boss' }] },
    ];
    const legacyEquip = getLegacyEquipment(items, maps);
    expect(legacyEquip.map((i) => i.id)).toEqual(['120装备']);
  });

  it('keeps unknown expansions in a safe fallback bucket', () => {
    const unknown = mapFixture(999, '未来未录入版本', '2人副本');
    const groups = groupMapsByLevel([unknown]);
    const fallback = groups.find((group) => group.id === 'unknown');
    expect(fallback?.maps).toEqual([unknown]);
    expect(fallback?.expansions).toEqual(['未来未录入版本']);
    expect(findLevelGroup('未来未录入版本')).toMatchObject({ id: 'unknown', era: 'unknown', eraName: '未知纪元', label: '『未来未录入版本』（未知等级）' });
  });

  it('classifies five-person variants together and leaves unsupported difficulties in other', () => {
    expect(classifyMapDifficulty('5人普通')).toBe('five');
    expect(classifyMapDifficulty('5人英雄')).toBe('five');
    expect(classifyMapDifficulty('5人挑战')).toBe('five');
    expect(classifyMapDifficulty('历程5人普通')).toBe('five');
    expect(classifyMapDifficulty('5人家园')).toBe('five');
    expect(classifyMapDifficulty('2人副本')).toBe('other');
  });

  it('returns the fixed difficulty order and allows callers to filter empty buckets', () => {
    const maps = [
      mapFixture(1, '丝路风语', '25人挑战'),
      mapFixture(2, '丝路风语', '10人英雄'),
      mapFixture(3, '丝路风语', '5人家园'),
      mapFixture(4, '丝路风语', '2人副本'),
    ];
    const groups = groupMapsByDifficulty(maps);
    expect(groups.map((group) => group.id)).toEqual(DIFFICULTY_GROUPS.map((group) => group.id));
    expect(groups.filter((group) => group.maps.length).map((group) => group.id)).toEqual(['five', '10-hero', '25-challenge', 'other']);
    expect(groups.map((group) => group.label)).toEqual([
      '5人秘境', '10人普通秘境', '10人英雄秘境', '10人挑战秘境',
      '25人普通秘境', '25人英雄秘境', '25人挑战秘境', '其他秘境',
    ]);
  });

  it('sorts 10/25-person maps by descending MapID while preserving five-person and other input order', () => {
    const maps = [
      mapFixture(101, '丝路风语', '10人普通'),
      mapFixture(303, '丝路风语', '10人普通'),
      mapFixture(202, '丝路风语', '25人英雄'),
      mapFixture(404, '丝路风语', '25人英雄'),
      mapFixture(505, '丝路风语', '5人普通'),
      mapFixture(606, '丝路风语', '5人普通'),
      mapFixture(707, '丝路风语', '2人副本'),
      mapFixture(808, '丝路风语', '2人副本'),
    ];
    const groups = groupMapsByDifficulty(maps);

    expect(groups.find((group) => group.id === '10-normal')?.maps.map((map) => map.mapId)).toEqual([303, 101]);
    expect(groups.find((group) => group.id === '25-hero')?.maps.map((map) => map.mapId)).toEqual([404, 202]);
    expect(groups.find((group) => group.id === 'five')?.maps.map((map) => map.mapId)).toEqual([505, 606]);
    expect(groups.find((group) => group.id === 'other')?.maps.map((map) => map.mapId)).toEqual([707, 808]);
  });

  it('provides clean level groups without era labels for origin client', () => {
    const originMaps = [
      mapFixture(263, '剑胆琴心', '10人普通'),
      mapFixture(240, '剑胆琴心', '10人普通'),
      mapFixture(46, '风起稻香', '25人英雄'),
    ];
    // 默认旗舰版含有纪元与 130/50 桶
    const stdGroups = groupMapsByLevel(originMaps, 'std');
    expect(stdGroups.some((g) => g.id === 'yu-50')).toBe(true);

    // 缘起端只包含 95~70 级分组，且完全没有鱼历/炜历时代标签
    const originGroups = groupMapsByLevel(originMaps, 'origin');
    expect(originGroups.some((g) => g.id === 'yu-50')).toBe(false);
    expect(originGroups.some((g) => g.id === 'lv-130')).toBe(false);
    expect(originGroups.map((g) => g.id)).toEqual(['lv-95', 'lv-90', 'lv-80', 'lv-70']);

    for (const group of originGroups) {
      expect(group.era).toBe('unknown');
      expect(group.eraName).toBe('');
      expect(group.label).not.toContain('鱼历');
      expect(group.label).not.toContain('炜历');
    }

    const currentSeason = getCurrentSeasonGroup(originMaps, 'origin');
    expect(currentSeason.id).toBe('lv-95');
    expect(currentSeason.name).toBe('剑胆琴心');
  });
});

async function compactCatalogFixture(overrides: Partial<RawCatalogSnapshot> = {}): Promise<RawCatalogSnapshot> {
  const snapshot: RawCatalogSnapshot = {
    schemaVersion: 1,
    client: 'std',
    catalogVersion: 'data.旗舰_苍生铸世_v1_261221',
    generatedAt: '2026-12-21T00:00:00.000Z',
    contentHash: '',
    source: 'fixture',
    stats: { maps: 1, bosses: 2, drops: 2, uniqueItems: 1 },
    completeness: {
      status: 'complete', expectedMapCount: 1, fetchedMapCount: 1,
      metadataMissing: 0, metadataMismatch: 0, failures: [],
    },
    maps: [{ mapId: 10, name: '测试副本', expansion: '苍生铸世', difficulty: '25人普通', bossNames: ['首领甲', '首领乙'], itemIds: ['测试装备'] }],
    items: [{ id: '测试装备', name: '测试装备', category: 'equipment', sources: [[10, 1], [10, '隐藏宝箱']] }],
    ...overrides,
  };
  const hashInput = JSON.stringify({ ...snapshot, catalogVersion: '', generatedAt: '', contentHash: '' });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hashInput));
  snapshot.contentHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return snapshot;
}

describe('compact catalog sources format & backward compatibility', () => {
  it('hydrates compact tuple sources (boss index + string fallback) and preserves legacy objects unchanged', async () => {
    const compact = await compactCatalogFixture();
    const hydrated = hydrateCatalogSnapshot(compact);

    expect(hydrated.items[0].sources).toEqual([
      { mapId: 10, mapName: '测试副本', expansion: '苍生铸世', difficulty: '25人普通', bossName: '首领乙' },
      { mapId: 10, mapName: '测试副本', expansion: '苍生铸世', difficulty: '25人普通', bossName: '隐藏宝箱' },
    ]);
    // 紧凑后再水合保持完全无损
    expect(compactCatalogSnapshot(hydrated)).toEqual(compact);
    // 已水合对象再次水合零拷贝返回原引用
    expect(hydrateCatalogSnapshot(hydrated)).toBe(hydrated);
  });

  it('validates compact data packs, returns hydrated CatalogSnapshot, and supports secondary validation', async () => {
    const compact = await compactCatalogFixture();
    const parsed = await parseCatalogDataPack(JSON.stringify(compact), 'std');

    expect(parsed.items[0].sources).toEqual([
      { mapId: 10, mapName: '测试副本', expansion: '苍生铸世', difficulty: '25人普通', bossName: '首领乙' },
      { mapId: 10, mapName: '测试副本', expansion: '苍生铸世', difficulty: '25人普通', bossName: '隐藏宝箱' },
    ]);
    // 模拟 parseCatalogDataPack -> saveCatalogOverride 二次校验：水合后仍能通过紧凑哈希校验
    await expect(validateCatalogSnapshot(parsed, 'std')).resolves.toBe(parsed);

    // 篡改水合后的来源字段（与 maps 不一致）必须拒绝
    const tampered: CatalogSnapshot = {
      ...parsed,
      items: [{
        ...parsed.items[0],
        sources: parsed.items[0].sources.map((src, idx) => (idx === 0 ? { ...src, mapName: '伪造副本' } : src)),
      }],
    };
    await expect(validateCatalogSnapshot(tampered, 'std')).rejects.toThrow('哈希校验失败');
  });

  it('rejects malformed compact tuple sources (out-of-bounds index, empty boss name, unknown map)', async () => {
    const outOfBounds = await compactCatalogFixture({
      items: [{ id: '测试装备', name: '测试装备', category: 'equipment', sources: [[10, 99]] }],
    });
    await expect(validateCatalogSnapshot(outOfBounds, 'std')).rejects.toThrow('首领索引');

    const emptyBoss = await compactCatalogFixture({
      items: [{ id: '测试装备', name: '测试装备', category: 'equipment', sources: [[10, '']] }],
    });
    await expect(validateCatalogSnapshot(emptyBoss, 'std')).rejects.toThrow('首领名称');

    const unknownMap = await compactCatalogFixture({
      items: [{ id: '测试装备', name: '测试装备', category: 'equipment', sources: [[999, 0]] }],
    });
    await expect(validateCatalogSnapshot(unknownMap, 'std')).rejects.toThrow('来源 MapID');
  });

  it('validates packaged std and origin compact catalogs and confirms substantial size savings', async () => {
    for (const [client, raw] of [['std', standardCatalogRaw], ['origin', originCatalogRaw]] as const) {
      expect(Array.isArray(raw.items[0].sources[0])).toBe(true);

      const validated = await validateCatalogSnapshot(raw, client);
      expect(validated.items.length).toBe(raw.stats.uniqueItems);
      expect(validated.items[0].sources[0]).toMatchObject({
        mapId: expect.any(Number),
        mapName: expect.any(String),
        expansion: expect.any(String),
        difficulty: expect.any(String),
        bossName: expect.any(String),
      });

      const compactBytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
      const expandedBytes = Buffer.byteLength(JSON.stringify(validated), 'utf8');
      expect(compactBytes).toBeLessThan(expandedBytes * 0.6);
    }
  });
});

describe('shared crawler/build helper libraries', () => {
  it('reads dynamic User-Agent from VERSION.json and maps concurrency pool in order', async () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/u);
    expect(DEFAULT_USER_AGENT).toBe(`JX3-Loot-Forge/${APP_VERSION}`);
    const out = await mapPool([1, 2, 3, 4], async (n: number) => n * 10, 2);
    expect(out).toEqual([10, 20, 30, 40]);
  });

  it('resolves standardized catalog version tags and compacts/hashes snapshots consistently', () => {
    const fixedDate = new Date('2026-12-26T04:00:00.000Z');
    expect(resolveCatalogVersionTag('std', [{ name: '洛阳之战', expansion: '苍生铸世' }], fixedDate))
      .toBe('data.旗舰_苍生铸世_v1_261226');
    expect(resolveCatalogVersionTag('origin', [{ name: '风雷刀谷', expansion: '剑胆琴心' }], fixedDate))
      .toBe('data.缘起_剑胆琴心_v3_261226');
    expect(resolveCatalogVersionTag('origin', [{ name: '上阳宫', expansion: '剑胆琴心' }], fixedDate))
      .toBe('data.缘起_剑胆琴心_v2_261226');

    const expanded = {
      schemaVersion: 1,
      client: 'std',
      catalogVersion: '',
      generatedAt: '',
      contentHash: '',
      maps: [{ mapId: 1, name: '副本', expansion: '苍生铸世', difficulty: '25人普通', bossNames: ['甲'], itemIds: ['物'] }],
      items: [{ id: '物', name: '物', category: 'equipment', sources: [{ mapId: 1, mapName: '副本', expansion: '苍生铸世', difficulty: '25人普通', bossName: '甲' }] }],
    };
    const compacted = compactSnapshotSources(expanded);
    expect(compacted.items[0].sources).toEqual([[1, 0]]);
    expect(computeSnapshotHash(compacted)).toMatch(/^[a-f0-9]{64}$/u);
  });
});
