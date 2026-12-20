import { describe, expect, it } from 'vitest';
import originCatalog from '../src/catalog/catalog.origin.json';
import standardCatalog from '../src/catalog/catalog.std.json';
import { orderBossNames, sortItemSources } from '../scripts/boss-order.mjs';

describe('orderBossNames', () => {
  it('sorts bosses by ID while preserving the game order', () => {
    expect(orderBossNames([
      { ID: 6, BOSS: '史朝义' },
      { ID: 1, BOSS: '突利和顺' },
      { ID: 2, BOSS: '\u7530\u627f\u55e3' },
      { ID: 5, BOSS: '阿史那承庆' },
      { ID: 3, BOSS: '伊曼·寂夜' },
      { ID: 4, BOSS: '伊曼·逐焰' },
    ])).toEqual(['突利和顺', '\u7530\u627f\u55e3', '伊曼·寂夜', '伊曼·逐焰', '阿史那承庆', '史朝义']);
  });

  it('uses ID instead of BossIndex for origin bosses', () => {
    expect(orderBossNames([
      { ID: 793, BossIndex: 2041, BOSS: '柳愚' },
      { ID: 792, BossIndex: 2049, BOSS: '史朝英' },
    ])).toEqual(['史朝英', '柳愚']);
  });

  it('deduplicates normalized names in first-seen order and skips empty names', () => {
    expect(orderBossNames([
      { ID: 1, BOSS: '  A\u0301  ' },
      { ID: 2, BOSS: 'Á' },
      { ID: 3, BOSS: '' },
      { ID: 4, BOSS: 'B' },
      { ID: 5, BOSS: null },
    ])).toEqual(['Á', 'B']);
  });

  it('keeps the original order when IDs are missing', () => {
    expect(orderBossNames([
      { BOSS: '先' },
      { ID: null, BOSS: '后' },
      { ID: '', BOSS: '中' },
    ])).toEqual(['先', '后', '中']);
  });
});

describe('sortItemSources', () => {
  it('sorts sources by map and boss appearance order', () => {
    const bossOrderByMapId = new Map([
      [10, new Map([['首领乙', 1], ['首领甲', 0]])],
    ]);
    const sources = [
      { mapId: 20, bossName: '跨副本首领', mapName: '副本二', difficulty: '普通' },
      { mapId: 10, bossName: '小怪', mapName: '副本一', difficulty: '普通' },
      { mapId: 10, bossName: '首领乙', mapName: '副本一', difficulty: '普通' },
      { mapId: 10, bossName: '宝箱', mapName: '副本一', difficulty: '普通' },
      { mapId: 10, bossName: '首领甲', mapName: '副本一', difficulty: '普通' },
    ];

    const sorted = sortItemSources(sources, bossOrderByMapId);

    expect(sorted.map((source) => [source.mapId, source.bossName])).toEqual([
      [10, '首领甲'],
      [10, '首领乙'],
      [10, '宝箱'],
      [10, '小怪'],
      [20, '跨副本首领'],
    ]);
    expect(sources[0].mapId).toBe(20);
  });

  it('uses map name and difficulty as text tie breakers', () => {
    const sources = [
      { mapId: 1, bossName: '首领', mapName: '乙本', difficulty: '普通' },
      { mapId: 1, bossName: '首领', mapName: '甲本', difficulty: '英雄' },
      { mapId: 1, bossName: '首领', mapName: '甲本', difficulty: '普通' },
    ];

    expect(sortItemSources(sources, new Map()).map((source) => [source.mapName, source.difficulty])).toEqual([
      ['乙本', '普通'],
      ['甲本', '普通'],
      ['甲本', '英雄'],
    ]);
  });
});

describe('snapshot boss order regression', () => {
  const stdByMapId = new Map(standardCatalog.maps.map((map) => [map.mapId, map.bossNames]));
  const originByMapId = new Map(originCatalog.maps.map((map) => [map.mapId, map.bossNames]));

  it('stores std dungeon bosses in game appearance order', () => {
    expect(stdByMapId.get(836)).toEqual(['突利和顺', '田承嗣', '伊曼·寂夜、伊曼·逐焰', '阿史那承庆', '史朝义']);
    expect(stdByMapId.get(868)).toEqual(['东方未暝', '安婉儿']);
    expect(stdByMapId.get(724)).toEqual(['巴图仁钦', '竭勒', '图南子', '叶葵', '尹雪尘']);
    expect(stdByMapId.get(271)).toEqual(['史朝英', '柳愚', '柳哲', '柳时清', '解语']);
  });

  it('stores origin dungeon bosses in game appearance order', () => {
    expect(originByMapId.get(964)).toEqual(['史朝英', '柳愚', '柳哲', '柳时清', '解语']);
    expect(originByMapId.get(963)).toEqual(['伊玛目', '柳秀岳', '柳鸾旗']);
    expect(originByMapId.get(199)).toEqual(['靺鞨三骑将', '安雨', '月华', '白陶', '史思明']);
  });
});
