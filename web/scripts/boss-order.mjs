function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function orderBossNames(bosses) {
  const ordered = bosses
    .map((boss, index) => ({ boss, index }))
    .sort((left, right) => {
      const leftId = left.boss?.ID;
      const rightId = right.boss?.ID;
      const leftHasId = leftId !== null && leftId !== '' && Number.isFinite(Number(leftId));
      const rightHasId = rightId !== null && rightId !== '' && Number.isFinite(Number(rightId));
      if (leftHasId && rightHasId && Number(leftId) !== Number(rightId)) {
        return Number(leftId) - Number(rightId);
      }
      return left.index - right.index;
    });

  const names = [];
  const seen = new Set();
  for (const { boss } of ordered) {
    const name = typeof boss?.BOSS === 'string' ? boss.BOSS.normalize('NFC').trim() : '';
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

export function sortItemSources(sources, bossOrderByMapId) {
  const rankOf = (source) => bossOrderByMapId.get(source.mapId)?.get(source.bossName) ?? Number.MAX_SAFE_INTEGER;
  return [...sources].sort((left, right) => (
    left.mapId - right.mapId
    || rankOf(left) - rankOf(right)
    || compareText(left.bossName, right.bossName)
    || compareText(left.mapName, right.mapName)
    || compareText(left.difficulty, right.difficulty)
  ));
}
