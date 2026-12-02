export const ZERO_PRICE_CANDIDATE_DIFFICULTIES = new Set([
  '5人普通',
  '历程5人普通',
  '5人英雄',
  '5人家园',
  '10人普通',
]);

function matchesLevelConstraint(candidateLevel, criteria) {
  const levels = criteria.levels instanceof Set ? criteria.levels : null;
  if (levels && levels.size > 0) {
    return Number.isFinite(candidateLevel) && levels.has(candidateLevel);
  }
  if (Number.isFinite(criteria.itemLevelMin) && Number.isFinite(criteria.itemLevelMax)) {
    return Number.isFinite(candidateLevel)
      && candidateLevel >= criteria.itemLevelMin
      && candidateLevel <= criteria.itemLevelMax;
  }
  if (Number.isFinite(criteria.itemLevel)) {
    return candidateLevel === criteria.itemLevel;
  }
  return true;
}

function matchesNumericConstraint(candidateValue, setConstraint, singleConstraint) {
  if (setConstraint instanceof Set && setConstraint.size > 0) {
    return Number.isFinite(candidateValue) && setConstraint.has(candidateValue);
  }
  if (Number.isFinite(singleConstraint)) {
    return candidateValue === singleConstraint;
  }
  return true;
}

/**
 * 判断魔盒返回的同名词条是否与目标装备为同品级、同部位的 0 金单刷/拆解变体。
 * 严格约束品级（Level）与拍卖行分类（AucGenre / AucSubType），防止同名低级任务白装误判。
 */
export function matchesZeroPriceVariant(candidateMeta, itemCriteria) {
  if (!candidateMeta || candidateMeta.Name !== itemCriteria.name) return false;
  if (candidateMeta.IsEquip !== true) return false;
  if (candidateMeta.Price !== 0 && candidateMeta.Price !== null) return false;
  if (!matchesLevelConstraint(candidateMeta.Level, itemCriteria)) return false;
  if (!matchesNumericConstraint(candidateMeta.AucGenre, itemCriteria.aucGenres, itemCriteria.aucGenre)) return false;
  if (!matchesNumericConstraint(candidateMeta.AucSubType, itemCriteria.aucSubTypes, itemCriteria.aucSubType)) return false;
  return true;
}

/**
 * 探测候选装备集合中是否存在卖店 0 铜的同名变体。
 */
export async function probeZeroPriceVariants(candidates, { client = 'std', fetchJson, mapPool, concurrency = 6 }) {
  const matchedNames = new Set();
  const failures = [];
  let done = 0;

  await mapPool(candidates, async (candidate) => {
    try {
      const value = await fetchJson(`/item_merged/name/${encodeURIComponent(candidate.name)}?client=${client}&strict=1&per=50`);
      const list = value && typeof value === 'object' && Array.isArray(value.list) ? value.list : [];
      if (list.some((meta) => matchesZeroPriceVariant(meta, candidate))) {
        matchedNames.add(candidate.name);
      }
    } catch (error) {
      failures.push(`${candidate.name}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      done += 1;
      if (done % 200 === 0 || done === candidates.length) {
        process.stdout.write(`zero-price probe ${done}/${candidates.length} (matched=${matchedNames.size}, failures=${failures.length})\n`);
      }
    }
  }, concurrency);

  return { matchedNames, failures };
}
