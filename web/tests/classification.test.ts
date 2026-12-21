import { describe, expect, it } from 'vitest';
import { classifyItem } from '../src/catalog/classification';

function classify(name: string, typeLabels: readonly string[], extra: Partial<Parameters<typeof classifyItem>[0]> = {}) {
  return classifyItem({ name, typeLabels, ...extra });
}

describe('client native structured metadata classification (v2)', () => {
  it('classifies weapons and armor regardless of future unknown TypeLabel', () => {
    expect(classify('新门派神兵', ['未收录新兵器'], { itemSource: 'weapon', itemSubType: 0 })).toMatchObject({
      category: 'equipment',
      classification: 'metadata',
      subtype: '未收录新兵器',
    });
    expect(classify('无标签武器', [], { itemSource: 'weapon', itemSubType: 0 })).toMatchObject({
      category: 'equipment',
      classification: 'metadata',
      subtype: '武器',
    });
    expect(classify('无标签护腕', [], { itemSource: 'armor', itemSubType: 10 })).toMatchObject({
      category: 'equipment',
      classification: 'metadata',
      subtype: '护腕',
    });
  });

  it('distinguishes real pets (trinket SubType=19) from pendants, cloaks, masks, and horse gear', () => {
    expect(classify('炽虎', ['其他'], { itemSource: 'trinket', itemSubType: 19, isEquip: true })).toMatchObject({
      category: 'pet',
      classification: 'metadata',
      subtype: '宠物',
    });
    expect(classify('兔每每', [], { itemSource: 'trinket', itemSubType: 11, isEquip: true })).toMatchObject({
      category: 'specialDrop',
      classification: 'metadata',
      subtype: '腰部挂件',
    });
    expect(classify('霜礼冰镞', [], { itemSource: 'trinket', itemSubType: 14, isEquip: true })).toMatchObject({
      category: 'specialDrop',
      classification: 'metadata',
      subtype: '背部挂件',
    });
    expect(classify('众相无我', [], { itemSource: 'trinket', itemSubType: 17, isEquip: true })).toMatchObject({
      category: 'specialDrop',
      classification: 'metadata',
      subtype: '面部挂件',
    });
    expect(classify('白鬼血泣', [], { itemSource: 'trinket', itemSubType: 22, isEquip: true })).toMatchObject({
      category: 'specialDrop',
      classification: 'metadata',
      subtype: '披风',
    });
    expect(classify('御马踏金·鞍饰', [], { itemSource: 'trinket', itemSubType: 23, isEquip: true })).toMatchObject({
      category: 'specialDrop',
      classification: 'metadata',
      subtype: '坐骑马具',
    });
    expect(classify('锁心翎', [], { itemSource: 'trinket', itemSubType: 30, isEquip: true })).toMatchObject({
      category: 'specialDrop',
      classification: 'metadata',
      subtype: '饰物',
    });
    expect(classify('踏炎乌骓·腾云', [], { itemSource: 'trinket', itemSubType: 15, isEquip: true })).toMatchObject({
      category: 'specialDrop',
      classification: 'metadata',
      subtype: '坐骑',
    });
  });

  it('classifies big enchants (other Genre=7) even when carrying armor TypeLabels', () => {
    expect(classify('定尘血石·御·腰', ['腰带'], { itemSource: 'other', itemGenre: 7, aucGenre: 13 })).toMatchObject({
      category: 'bigEnchant',
      classification: 'metadata',
      subtype: '腰带',
    });
    expect(classify('白虹贯岩·戒指（根骨）', ['上衣'], { itemSource: 'other', itemGenre: 7, aucGenre: 13 })).toMatchObject({
      category: 'bigEnchant',
      classification: 'metadata',
      subtype: '上衣',
    });
    expect(classify('瑶池灵玉·伤·武', ['武器'], { itemSource: 'other', itemGenre: 7, aucGenre: 13 })).toMatchObject({
      category: 'bigEnchant',
      classification: 'metadata',
      subtype: '武器',
    });
    expect(classify('流纹磨石', ['武器'], { itemSource: 'other', itemGenre: 3, aucGenre: 13 })).toMatchObject({
      category: 'smallEnchant',
      classification: 'metadata',
      subtype: '武器',
    });
  });

  it('activates task items via isQuest / Genre=2 while keeping specialWeapon & currency whitelists higher', () => {
    expect(classify('墨家机关齿轮', [], { itemSource: 'other', itemGenre: 2, isQuest: true })).toMatchObject({
      category: 'task',
      classification: 'metadata',
      subtype: '任务物品',
    });
    expect(classify('火正令牌', ['其他'], { itemSource: 'other', itemGenre: 2, isQuest: true })).toMatchObject({
      category: 'specialWeapon',
    });
    expect(classify('养心丹', ['其他'], { itemSource: 'other', itemGenre: 2, isQuest: true })).toMatchObject({
      category: 'currency',
    });
  });

  it('classifies other Genre=5/18/20/21/22/24(ST=2) and exchange SubType=6 accurately', () => {
    expect(classify('踏清辉', [], { itemSource: 'other', itemGenre: 5 })).toMatchObject({ category: 'specialDrop', classification: 'metadata' });
    expect(classify('玄缘番锦袍', [], { itemSource: 'other', itemGenre: 18, itemSubType: 2 })).toMatchObject({ category: 'specialDrop', classification: 'metadata' });
    expect(classify('天工机关木桩', ['景观'], { itemSource: 'other', itemGenre: 20, itemSubType: 1, aucGenre: 21 })).toMatchObject({ category: 'furniture', classification: 'metadata' });
    expect(classify('象心灵犀', [], { itemSource: 'other', itemGenre: 21 })).toMatchObject({ category: 'specialDrop', classification: 'metadata' });
    expect(classify('头顶表情【爆炸】', [], { itemSource: 'other', itemGenre: 22 })).toMatchObject({ category: 'specialDrop', classification: 'metadata' });
    expect(classify('《冰心诀·秘卷》', [], { itemSource: 'other', itemGenre: 24, itemSubType: 2, aucGenre: 24 })).toMatchObject({ category: 'companion', classification: 'metadata' });
    expect(classify('剑茗帽·霸刀', [], { itemSource: 'other', itemSubType: 6 })).toMatchObject({ category: 'equipmentExchange', classification: 'metadata', subtype: '帽子' });
    expect(classify('兄弟宴', ['食物'], { itemSource: 'other', itemGenre: 14, itemSubType: 6, aucGenre: 9 })).toMatchObject({ category: 'consumable', classification: 'metadata' });
  });

  it('maps AucGenre accurately including 22 -> specialDrop (no longer pet)', () => {
    expect(classify('如愿', [], { itemSource: 'other', aucGenre: 22 })).toMatchObject({ category: 'specialDrop' });
    expect(classify('切玉骨', [], { itemSource: 'other', itemGenre: 3, aucGenre: 10 })).toMatchObject({ category: 'material' });
    expect(classify('挂件包·背部', [], { itemSource: 'other', itemGenre: 3, aucGenre: 6 })).toMatchObject({ category: 'material' });
    expect(classify('伍级五彩石', [], { itemSource: 'other', itemGenre: 8, aucGenre: 15 })).toMatchObject({ category: 'material' });
    expect(classify('缝纫配方箱', [], { itemSource: 'other', itemGenre: 3, aucGenre: 8 })).toMatchObject({ category: 'recipe' });
    expect(classify('门派秘笈', [], { itemSource: 'other', itemGenre: 3, aucGenre: 7 })).toMatchObject({ category: 'recipe' });
    expect(classify('中品护心散', [], { itemSource: 'other', itemGenre: 1, aucGenre: 9 })).toMatchObject({ category: 'consumable' });
  });
});

describe('TypeLabel primary classification fallback (no itemSource)', () => {
  it.each([
    ['傲霜刀', 'equipment'],
    ['帽子', 'equipment'],
    ['长兵', 'equipment'],
    ['折扇', 'equipment'],
    ['牵丝轮', 'equipment'],
    ['材料', 'material'],
    ['五行石', 'material'],
    ['背部挂件', 'specialDrop'],
    ['披风', 'specialDrop'],
    ['饰物', 'specialDrop'],
    ['坐骑鞍具', 'specialDrop'],
    ['面部挂件', 'specialDrop'],
    ['成衣', 'specialDrop'],
    ['成衣帽子', 'specialDrop'],
    ['头饰', 'specialDrop'],
    ['外观', 'specialDrop'],
    ['外观礼盒', 'specialDrop'],
    ['坐骑', 'specialDrop'],
    ['道学', 'recipe'],
    ['杂集', 'recipe'],
    ['家具', 'furniture'],
    ['建筑', 'furniture'],
    ['武器', 'smallEnchant'],
    ['物品强化', 'bigEnchant'],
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

  it('does not apply name rules to a non-other unknown TypeLabel without itemSource', () => {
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

describe('minimal name fallbacks and whitelists', () => {
  it.each([
    ['飞仙玄晶', 'bigIron'],
    ['鸣沙陨铁', 'smallIron'],
    ['天机残卷（上衣）·夜守', 'bigEnchant'],
    ['天机残页（腰带）·逐虎', 'bigEnchant'],
    ['天机玉轴（鞋子）·琴', 'bigEnchant'],
    ['天机附魔·上衣·骨（壹）', 'bigEnchant'],
    ['宝具玉匣·英雄夜守孤城·极', 'equipmentExchange'],
    ['神兵玉匣·长歌', 'equipmentExchange'],
    ['秘境宝藏·空城殿·上·奇', 'equipmentExchange'],
    ['三宿岩·戒', 'equipmentExchange'],
    ['蚩灵护腕·霸刀', 'equipmentExchange'],
    ['神兵砺石·挑战风雷刀谷', 'specialWeapon'],
    ['百兵秘匣', 'specialWeapon'],
    ['炎枪重黎', 'specialWeapon'],
    ['九花玉露散', 'currency'],
  ] as const)('classifies %s as %s', (name, category) => {
    expect(classify(name, [])).toMatchObject({ category });
  });

  it('does not mutate or normalize the caller TypeLabel array', () => {
    const labels = ['其他'] as const;
    const result = classify('普通掉落', labels);
    expect(result.typeLabels).toEqual(['其他']);
    expect(result.typeLabels).not.toBe(labels);
    expect(labels).toEqual(['其他']);
  });

  it('keeps an unmatched missing TypeLabel item unclassified and falls back 其他 to specialDrop', () => {
    expect(classify('没有规则命中的掉落', [])).toMatchObject({
      category: 'unknown',
      classification: 'type-label-missing-fallback',
    });
    expect(classify('没有规则命中的掉落', ['其他'])).toMatchObject({
      category: 'specialDrop',
      classification: 'type-label-other-rule',
    });
  });

  it('never writes the sentinel 其他 as subtype', () => {
    expect(classify('某件兑换牌·戒指', ['其他'], { aucGenre: 20 }).subtype).not.toBe('其他');
  });
});
