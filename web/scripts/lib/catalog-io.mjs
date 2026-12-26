import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIB_DIR = dirname(fileURLToPath(import.meta.url));
export const WEB_PROJECT_DIR = resolve(LIB_DIR, '../..');
export const VERSION_RULES_PATH = resolve(WEB_PROJECT_DIR, 'src/catalog/version-rules.json');
export const HASH_ALGORITHM = 'sha256-json-v1-excluding-generatedAt-catalogVersion-contentHash';

const DEFAULT_VERSION_RULES = JSON.parse(readFileSync(VERSION_RULES_PATH, 'utf8'));

export function shanghaiShortDate(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: '2-digit', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}${parts.month}${parts.day}`;
}

export function computeSnapshotHash(snapshot) {
  const stablePayload = JSON.stringify({ ...snapshot, catalogVersion: '', generatedAt: '', contentHash: '' });
  return createHash('sha256').update(stablePayload).digest('hex');
}

/**
 * 将快照中 `items[*].sources` 转为紧凑元组 `[mapId, bossIndexOrName]`。
 * 若 bossName 位于对应 map.bossNames 中，存数字下标；否则存 bossName 字符串兜底。
 */
export function compactSnapshotSources(snapshot) {
  const mapById = new Map();
  const bossIndexByMapId = new Map();
  for (const map of snapshot.maps) {
    mapById.set(map.mapId, map);
    bossIndexByMapId.set(map.mapId, new Map(map.bossNames.map((name, index) => [name, index])));
  }

  const items = snapshot.items.map((item) => ({
    ...item,
    sources: item.sources.map((source) => {
      if (Array.isArray(source)) {
        const [mapId, bossRef] = source;
        const map = mapById.get(mapId);
        if (!map) throw new Error(`物品“${item.name}”引用了不存在的 MapID: ${mapId}`);
        if (typeof bossRef === 'number') {
          if (!Number.isSafeInteger(bossRef) || bossRef < 0 || bossRef >= map.bossNames.length) {
            throw new Error(`物品“${item.name}”引用了越界的首领索引: ${mapId}[${bossRef}]`);
          }
          return [mapId, bossRef];
        }
        if (typeof bossRef !== 'string' || bossRef.length === 0) {
          throw new Error(`物品“${item.name}”包含无效的来源首领名称。`);
        }
        const bossIndex = bossIndexByMapId.get(mapId)?.get(bossRef);
        return bossIndex !== undefined ? [mapId, bossIndex] : [mapId, bossRef];
      }

      const map = mapById.get(source.mapId);
      if (!map) throw new Error(`物品“${item.name}”引用了不存在的 MapID: ${source.mapId}`);
      const bossIndex = bossIndexByMapId.get(source.mapId)?.get(source.bossName);
      return bossIndex !== undefined ? [source.mapId, bossIndex] : [source.mapId, source.bossName];
    }),
  }));

  return {
    ...snapshot,
    items,
  };
}

/**
 * 依据 `web/src/catalog/version-rules.json` 与 AGENTS.md 数据包版本命名规范，
 * 生成 `data.<客户端>_<资料片名>_v<赛季序号>_<YYMMDD>` 标准标识。
 */
export function resolveCatalogVersionTag(client, mapList = [], date = new Date(), versionRules = DEFAULT_VERSION_RULES) {
  const yymmdd = shanghaiShortDate(date);
  const rule = versionRules[client];
  if (!rule) throw new Error(`Unsupported catalog client: ${client}`);

  if (client === 'origin' && Array.isArray(mapList) && mapList.length > 0) {
    // 大版本探测：v3=风骨霸刀(风雷刀谷/夕颜阁), v2=弈血上阳(上阳宫/归墟), v1=剑胆琴心(永王行宫/仙侣庭园)
    const hasFenggu = mapList.some((m) => m.name?.includes('风雷刀谷') || m.name?.includes('夕颜阁'));
    const hasYixue = mapList.some((m) => m.name?.includes('上阳宫') || m.name?.includes('归墟'));
    const season = hasFenggu ? 'v3' : hasYixue ? 'v2' : 'v1';
    return `data.${rule.client}_${rule.expansion}_${season}_${yymmdd}`;
  }

  if (client === 'std' && Array.isArray(mapList) && mapList.length > 0) {
    const hasCangsheng = mapList.some((m) => m.expansion?.includes('苍生铸世') || m.name?.includes('洛阳之战'));
    if (hasCangsheng) {
      const expansion = rule.expansion === '苍生铸世' ? rule.expansion : '苍生铸世';
      const season = rule.expansion === '苍生铸世' ? rule.season : 'v1';
      return `data.${rule.client}_${expansion}_${season}_${yymmdd}`;
    }
  }

  return `data.${rule.client}_${rule.expansion}_${rule.season}_${yymmdd}`;
}

export async function writeCatalogAndManifest(snapshot, options = {}) {
  const projectDir = options.projectDir ?? WEB_PROJECT_DIR;
  const client = options.client ?? snapshot.client;
  if (client !== 'std' && client !== 'origin') {
    throw new Error(`Unsupported catalog client: ${client}`);
  }

  const sourcePath = resolve(projectDir, `src/catalog/catalog.${client}.json`);
  const tempPath = `${sourcePath}.tmp`;
  const publicSnapshotPath = resolve(projectDir, `public/data/catalog.${client}.json`);
  const publicManifestPath = resolve(projectDir, `public/data/manifest.${client}.json`);

  const serialized = `${JSON.stringify(snapshot)}\n`;
  await mkdir(dirname(sourcePath), { recursive: true });
  await mkdir(dirname(publicSnapshotPath), { recursive: true });
  await mkdir(dirname(publicManifestPath), { recursive: true });

  await writeFile(tempPath, serialized, 'utf8');
  await unlink(sourcePath).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  await rename(tempPath, sourcePath);
  await writeFile(publicSnapshotPath, serialized, 'utf8');

  const manifest = {
    schemaVersion: 1,
    client: snapshot.client,
    catalogVersion: snapshot.catalogVersion,
    generatedAt: snapshot.generatedAt,
    contentHash: snapshot.contentHash,
    stats: snapshot.stats,
    completeness: snapshot.completeness,
    source: snapshot.source,
    hashAlgorithm: HASH_ALGORITHM,
    snapshotUrl: `./catalog.${client}.json`,
  };
  const manifestSerialized = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(publicManifestPath, manifestSerialized, 'utf8');

  return {
    sourcePath,
    publicSnapshotPath,
    publicManifestPath,
    manifest,
    serializedBytes: Buffer.byteLength(serialized, 'utf8'),
  };
}
