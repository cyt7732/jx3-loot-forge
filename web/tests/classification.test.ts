import { describe, expect, it } from 'vitest';
import { classifyItem } from '../src/catalog/classification';

function classify(name: string, typeLabels: readonly string[], extra: Partial<Parameters<typeof classifyItem>[0]> = {}) {
  return classifyItem({ name, typeLabels, ...extra });
}

describe('TypeLabel primary classification', () => {
  it.each([
    ['傲霜刀', 'equipment'],
    ['帽子', 'equipment'],
    ['材料', 'material'],
    ['五行石', 'material'],
    ['背部挂件', 'specialDrop'],
    ['坐骑', 'specialDrop'],
    ['道学', 'recipe'],
    ['杂集', 'recipe'],
    ['家具', 'furniture'],
    ['建筑', 'furniture'],
    ['武器', 'smallEnchant'],
    ['物品强化', 'bigEnchant'],
    ['长兵', 'equipment'],
    ['折扇', 'equipment'],
    ['牵丝轮', 'equipment'],
    ['披风', 'specialDrop'],
    ['饰物', 'specialDrop'],
    ['坐骑鞍具', 'specialDrop'],
    ['面部挂件', 'specialDrop'],
    ['成衣', 'specialDrop'],
    ['成衣帽子', 'specialDrop'],
    ['头饰', 'specialDrop'],
    ['外观', 'specialDrop'],
    ['外观礼盒', 'specialDrop'],
    ['特殊材料', 'material'],
    ['铸造', 'material'],
    ['缝纫', 'material'],
    ['包裹', 'material'],
    ['丹药', 'consumable'],
    ['侠客养成', 'companion'],
  ] as const)('maps %s to %s', (typeLabel, category) => {
    expect(classify('普通名称', [typeLabel])).toMatchObject({
      category,
      classification: 'type-label',
      subtype: typeLabel,
      typeLabels: [typeLabel],
    });
  });

  it('does not apply name rules to a non-other unknown TypeLabel', () => {
    expect(classify('这件物品玄晶', ['上游新标签'])).toMatchObject({
      category: 'unknown',
      classification: 'unknown',
    });
  });

  it('uses a recognized non-other label even when another raw label is 其他', () => {
    expect(classify('焕彩玉·鞋子', ['其他', '材料'])).toMatchObject({
      category: 'material',
      classification: 'type-label',
    });
  });
});

describe('TypeLabel=其他 guard and secondary rules', () => {
  it('requires the raw TypeLabel array to be exactly one 其他', () => {
    expect(classify('普通掉落', [])).toMatchObject({ category: 'unknown', classification: 'type-label-missing-fallback' });
    expect(classify('普通掉落', ['其他', '其他'])).toMatchObject({ category: 'unknown', classification: 'unknown' });
    expect(classify('普通掉落', ['其他', '未收录标签'])).toMatchObject({ category: 'unknown', classification: 'unknown' });
    expect(classify('普通掉落', [' 其他'])).toMatchObject({ category: 'unknown', classification: 'unknown' });
  });

  it('recognizes a pet from equip metadata without a usable slot before name rules', () => {
    expect(classify('一件玄晶宠物', ['其他'], { isEquip: true })).toMatchObject({ category: 'pet', classification: 'type-label-other-rule' });
    expect(classify('一件玄晶宠物', ['其他'], { isEquip: true, slots: ['unknown'] })).toMatchObject({ category: 'pet' });
    expect(classify('一件玄晶宠物', ['其他'], { isEquip: true, slot: '' })).toMatchObject({ category: 'pet' });
    expect(classify('一件玄晶', ['其他'], { isEquip: true, slot: 'head' })).toMatchObject({ category: 'bigIron' });
  });

  it.each([
    ['玄晶', 'bigIron'],
    ['陨铁', 'smallIron'],
  ] as const)('maps a name ending in %s to %s', (suffix, category) => {
    expect(classify(`物品${suffix}`, ['其他'])).toMatchObject({ category, classification: 'type-label-other-rule' });
  });

  it.each([
    ['秘境宝藏·空城殿·上·奇', 'equipmentExchange'],
    ['三宿岩·戒', 'equipmentExchange'],
    ['三宿·任意名称', 'equipmentExchange'],
    ['神兵玉匣·长歌', 'equipmentExchange'],
    ['秘境宝藏碎片·上衣', 'equipmentExchange'],
  ] as const)('maps exchange prefix/name %s to %s', (name, category) => {
    expect(classify(name, ['其他'])).toMatchObject({ category, classification: 'type-label-other-rule' });
  });

  it('recognizes a set + equipment part + school structure', () => {
    expect(classify('蚩灵护腕·霸刀', ['其他'])).toMatchObject({ category: 'equipmentExchange' });
    expect(classify('套装·上衣·七秀', ['其他'])).toMatchObject({ category: 'equipmentExchange' });
    expect(classify('蚩灵·不存在门派', ['其他'])).toMatchObject({ category: 'specialDrop' });
  });

  it.each([
    '三宿岩·项链',
    '探幽宝藏·武器',
    '探幽宝藏·首饰',
    '焕彩玉·鞋子',
    '超拔之玉·帽',
    '烛天帽·精制',
    '蚩灵护腕·霸刀',
    '焕彩玉·上装',
    '焕彩石·头/腕/腰',
    '探幽宝藏·防具',
  ])('recognizes an equipment-part token in %s', (name) => {
    expect(classify(name, ['其他'])).toMatchObject({ category: 'equipmentExchange' });
  });

  it('uses specialDrop as the final other-label fallback', () => {
    expect(classify('没有规则命中的掉落', ['其他'])).toMatchObject({
      category: 'specialDrop',
      classification: 'type-label-other-rule',
    });
  });
});

describe('missing TypeLabel positive fallback', () => {
  it.each([
    ['破军衣·七秀', 'equipmentExchange'],
    ['秘境宝藏·空城殿·上·奇', 'equipmentExchange'],
    ['三宿岩·戒', 'equipmentExchange'],
    ['神兵玉匣·天极帽', 'equipmentExchange'],
    ['秘境宝藏碎片·英雄一之窟', 'equipmentExchange'],
    ['焕彩玉·鞋子', 'equipmentExchange'],
  ] as const)('uses exchange rules for %s', (name, category) => {
    expect(classify(name, [])).toMatchObject({
      category,
      classification: 'type-label-missing-fallback',
      typeLabels: [],
    });
  });

  it('recognizes the current 刀宗 school in the set structure', () => {
    expect(classify('鹤梦帽·刀宗', [])).toMatchObject({
      category: 'equipmentExchange',
      classification: 'type-label-missing-fallback',
    });
  });

  it.each([
    ['飞仙玄晶', 'bigIron'],
    ['鸣沙陨铁', 'smallIron'],
  ] as const)('uses the iron suffix rule for missing TypeLabel %s', (name, category) => {
    expect(classify(name, [])).toMatchObject({
      category,
      classification: 'type-label-missing-fallback',
      typeLabels: [],
    });
  });

  it('recognizes a pet from missing TypeLabel equipment metadata', () => {
    expect(classify('大眼崽', [], { isEquip: true, slots: ['unknown'] })).toMatchObject({
      category: 'pet',
      classification: 'type-label-missing-fallback',
      typeLabels: [],
    });
  });

  it('keeps an unmatched missing TypeLabel item unclassified', () => {
    expect(classify('没有规则命中的掉落', [])).toMatchObject({
      category: 'unknown',
      classification: 'type-label-missing-fallback',
      typeLabels: [],
    });
  });

  it('does not let an empty label mixed with another unknown label trigger name rules', () => {
    expect(classify('秘境宝藏·空城殿·上·奇', ['', '上游新标签'])).toMatchObject({
      category: 'unknown',
      classification: 'unknown',
    });
  });
});

describe('classification purity and raw-label preservation', () => {
  it('does not mutate or normalize the caller TypeLabel array', () => {
    const labels = ['其他'] as const;
    const result = classify('普通掉落', labels);
    expect(result.typeLabels).toEqual(['其他']);
    expect(result.typeLabels).not.toBe(labels);
    expect(labels).toEqual(['其他']);
  });

  it('does not misclassify a non-other name containing 玄晶', () => {
    expect(classify('普通玄晶名称', ['未知上游标签'])).toMatchObject({ category: 'unknown' });
  });
});

describe('specialWeapon classification (特效武器/胚子/升级道具)', () => {
  it('classifies sect special weapons and pre-weapons as specialWeapon while preserving equipment subtype', () => {
    expect(classify('血影天宇舞姬', ['双兵'])).toMatchObject({
      category: 'specialWeapon',
      classification: 'type-label',
      subtype: '双兵',
      typeLabels: ['双兵'],
    });
    expect(classify('蝎心忘情', ['毒经'])).toMatchObject({
      category: 'specialWeapon',
      classification: 'type-label',
      subtype: '毒经',
    });
    expect(classify('炎枪重黎', ['长兵'])).toMatchObject({
      category: 'specialWeapon',
      classification: 'type-label',
      subtype: '长兵',
    });
    expect(classify('五相斩', ['傲霜刀'])).toMatchObject({
      category: 'specialWeapon',
      classification: 'type-label',
      subtype: '傲霜刀',
    });
  });

  it('classifies quest tokens and upgrade items with 其他 or empty TypeLabel as specialWeapon', () => {
    expect(classify('天玄冰', ['其他'])).toMatchObject({
      category: 'specialWeapon',
      classification: 'type-label-other-rule',
    });
    expect(classify('火正令牌', ['其他'])).toMatchObject({
      category: 'specialWeapon',
      classification: 'type-label-other-rule',
    });
    expect(classify('陨海晶', [])).toMatchObject({
      category: 'specialWeapon',
      classification: 'type-label-missing-fallback',
    });
  });

  it('classifies currency/numeric items (pills, vouchers, tea cakes) into currency', () => {
    expect(classify('九花玉露散', ['其他'])).toMatchObject({
      category: 'currency',
      classification: 'type-label-other-rule',
    });
    expect(classify('匡义符·月', ['其他'])).toMatchObject({
      category: 'currency',
      classification: 'type-label-other-rule',
    });
    expect(classify('炼气丸', [])).toMatchObject({
      category: 'currency',
      classification: 'type-label-missing-fallback',
    });
    expect(classify('维峰丹', [])).toMatchObject({
      category: 'currency',
      classification: 'type-label-missing-fallback',
    });
    expect(classify('上品茶饼·兑', [])).toMatchObject({
      category: 'currency',
      classification: 'type-label-missing-fallback',
    });
  });

  it('classifies companion skill scrolls into companion', () => {
    expect(classify('《冰心诀·秘卷》', [])).toMatchObject({
      category: 'companion',
      classification: 'type-label-missing-fallback',
    });
    expect(classify('《纵横之剑·捭》', [])).toMatchObject({
      category: 'companion',
      classification: 'type-label-missing-fallback',
    });
  });
});


describe('AucGenre structured signals', () => {
  it('classifies AucGenre=22 as pet even without IsEquip or slot evidence', () => {
    // 上游把宠物装备/礼盒也归在 22，这些物品缺少 IsEquip 与装槽信息，旧规则会漏判成 unknown
    expect(classify('如愿', [], { aucGenre: 22, aucSubType: 4 })).toMatchObject({
      category: 'pet',
      classification: 'type-label-missing-fallback',
      subtype: '宠物',
    });
    expect(classify('帝煞玄甲', [], { aucGenre: 22, aucSubType: 5 })).toMatchObject({ category: 'pet' });
  });

  it('keeps the IsEquip fallback for pets whose AucGenre is null', () => {
    expect(classify('三相枢', [], { isEquip: true, slots: ['unknown'] })).toMatchObject({ category: 'pet' });
    expect(classify('三相枢', [], { isEquip: true })).toMatchObject({ category: 'pet' });
  });

  it('does not treat AucGenre=20 as an exchange signal', () => {
    // 实测 genre 20 是「其他」容器：玄铁/玄晶/宠物/特效武器都落在 20，
    // 兑换牌判定必须继续依赖名称规则。
    expect(classify('乌金陨铁', ['其他'], { aucGenre: 20, aucSubType: 2 })).toMatchObject({ category: 'smallIron' });
    expect(classify('大眼崽', ['其他'], { aucGenre: 20, aucSubType: 2, isEquip: true })).toMatchObject({ category: 'pet' });
    // 无名称证据时必须回落到「其他」兜底，而不是被 genre 20 误判成兑换牌
    expect(classify('某个普通杂项', ['其他'], { aucGenre: 20, aucSubType: 2 }).category).not.toBe('equipmentExchange');
  });

  it('derives an armor subtype from AucGenre when TypeLabel is missing', () => {
    expect(classify('某件无标签护腕', [], { aucGenre: 3, aucSubType: 6 })).toMatchObject({
      category: 'equipmentExchange',
      subtype: '护腕',
    });
    expect(classify('某件无标签戒指', [], { aucGenre: 4, aucSubType: 2 })).toMatchObject({ subtype: '戒指' });
  });

  it('prefers the authoritative TypeLabel over the genre-derived part name', () => {
    expect(classify('万槊枪', ['长兵类'], { aucGenre: 1, aucSubType: 2 })).toMatchObject({
      category: 'equipment',
      subtype: '长兵类',
    });
  });

  it('falls back to a category default subtype when no label or genre is available', () => {
    expect(classify('炎枪重黎', ['其他'])).toMatchObject({ category: 'specialWeapon', subtype: '特效武器' });
    expect(classify('七煞', [], { isEquip: true })).toMatchObject({ category: 'pet', subtype: '宠物' });
  });

  it('never writes the sentinel 其他 as subtype', () => {
    const result = classify('某件兑换牌·戒指', ['其他'], { aucGenre: 20 });
    expect(result.subtype).not.toBe('其他');
  });
});

