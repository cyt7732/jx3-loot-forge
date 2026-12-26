import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compactSnapshotSources,
  computeSnapshotHash,
  resolveCatalogVersionTag,
  writeCatalogAndManifest,
} from './lib/catalog-io.mjs';
import { fetchJson, mapPool } from './lib/http.mjs';
import { probeZeroPriceVariants, ZERO_PRICE_CANDIDATE_DIFFICULTIES } from './zero-price-probe.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = resolve(SCRIPT_DIR, '..');
const CATALOG_PATH = resolve(PROJECT_DIR, 'src/catalog/catalog.std.json');
const CONCURRENCY = 6;

function getSourceDifficulty(source, mapById) {
  if (Array.isArray(source)) {
    return mapById.get(source[0])?.difficulty ?? '';
  }
  return typeof source?.difficulty === 'string' ? source.difficulty : (mapById.get(source?.mapId)?.difficulty ?? '');
}

async function main() {
  const snapshot = JSON.parse(await readFile(CATALOG_PATH, 'utf8'));
  if (snapshot.schemaVersion !== 1 || snapshot.client !== 'std' || !Array.isArray(snapshot.maps) || !Array.isArray(snapshot.items)) {
    throw new Error('catalog.std.json 结构不受支持。');
  }

  const mapById = new Map(snapshot.maps.map((map) => [map.mapId, map]));
  const candidates = snapshot.items.filter((item) => (
    item.category === 'equipment'
    && Array.isArray(item.sources)
    && item.sources.some((source) => ZERO_PRICE_CANDIDATE_DIFFICULTIES.has(getSourceDifficulty(source, mapById)))
  ));

  process.stdout.write(`旗舰端待核查装备 ${candidates.length} 件...\n`);
  const { matchedNames, failures } = await probeZeroPriceVariants(candidates, {
    client: 'std',
    fetchJson,
    mapPool,
    concurrency: CONCURRENCY,
  });

  if (failures.length > Math.max(10, Math.ceil(candidates.length * 0.01))) {
    throw new Error(`0 金变体探测失败过多 (${failures.length}/${candidates.length})，中止更新：\n${failures.slice(0, 10).join('\n')}`);
  }
  if (failures.length > 0) {
    process.stderr.write(`存在 ${failures.length} 项探测失败（低于 1% 阈值）:\n${failures.join('\n')}\n`);
  }

  snapshot.items = snapshot.items.map((item) => {
    if (matchedNames.has(item.name)) {
      return { ...item, hasZeroPriceVariant: true };
    }
    if ('hasZeroPriceVariant' in item) {
      const copy = { ...item };
      delete copy.hasZeroPriceVariant;
      return copy;
    }
    return item;
  });

  const compacted = compactSnapshotSources(snapshot);
  const now = new Date();
  compacted.generatedAt = now.toISOString();
  compacted.contentHash = computeSnapshotHash(compacted);
  compacted.catalogVersion = resolveCatalogVersionTag('std', compacted.maps, now);

  await writeCatalogAndManifest(compacted, { projectDir: PROJECT_DIR, client: 'std' });

  process.stdout.write(`[SUCCESS] 标记含 0 金变体装备 ${matchedNames.size} 件；catalogVersion=${compacted.catalogVersion} hash=${compacted.contentHash}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
