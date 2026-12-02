import { createHash } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeZeroPriceVariants, ZERO_PRICE_CANDIDATE_DIFFICULTIES } from './zero-price-probe.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = resolve(SCRIPT_DIR, '..');
const CATALOG_PATH = resolve(PROJECT_DIR, 'src/catalog/catalog.std.json');
const TEMP_PATH = resolve(PROJECT_DIR, 'src/catalog/catalog.std.json.tmp');
const PUBLIC_SNAPSHOT_PATH = resolve(PROJECT_DIR, 'public/data/catalog.std.json');
const PUBLIC_MANIFEST_PATH = resolve(PROJECT_DIR, 'public/data/manifest.std.json');
const BASE_URL = 'https://node.jx3box.com';
const CONCURRENCY = 6;

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

async function fetchJson(path, attempt = 0) {
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      headers: { accept: 'application/json', 'user-agent': 'JX3-Loot-Forge/1.7.0' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    if (attempt < 4) {
      await sleep(500 * (2 ** attempt) + Math.random() * 250);
      return fetchJson(path, attempt + 1);
    }
    throw error;
  }
  if (!response.ok) {
    if ((response.status === 408 || response.status === 429 || response.status >= 500) && attempt < 4) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * (2 ** attempt) + Math.random() * 250;
      await sleep(delay);
      return fetchJson(path, attempt + 1);
    }
    throw new Error(`${path} returned HTTP ${response.status}`);
  }
  const value = await response.json();
  if (value && typeof value === 'object' && !Array.isArray(value) && value.code && value.msg) {
    throw new Error(`${path} returned business error ${value.code}: ${value.msg}`);
  }
  return value;
}

async function mapPool(values, worker, concurrency = CONCURRENCY) {
  const output = new Array(values.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await worker(values[index], index);
    }
  }));
  return output;
}

function shanghaiShortDate(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: '2-digit', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}${parts.month}${parts.day}`;
}

async function main() {
  const snapshot = JSON.parse(await readFile(CATALOG_PATH, 'utf8'));
  if (snapshot.schemaVersion !== 1 || snapshot.client !== 'std' || !Array.isArray(snapshot.items)) {
    throw new Error('catalog.std.json 结构不受支持。');
  }

  const candidates = snapshot.items.filter((item) => (
    item.category === 'equipment'
    && Array.isArray(item.sources)
    && item.sources.some((source) => ZERO_PRICE_CANDIDATE_DIFFICULTIES.has(source.difficulty))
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

  const now = new Date();
  const generatedAt = now.toISOString();
  const yymmdd = shanghaiShortDate(now);
  const stablePayload = JSON.stringify({ ...snapshot, catalogVersion: '', generatedAt: '', contentHash: '' });
  const contentHash = createHash('sha256').update(stablePayload).digest('hex');

  snapshot.generatedAt = generatedAt;
  snapshot.contentHash = contentHash;
  snapshot.catalogVersion = `data.旗舰_苍生铸世_v1_${yymmdd}`;

  const serialized = `${JSON.stringify(snapshot)}\n`;
  await writeFile(TEMP_PATH, serialized, 'utf8');
  await unlink(CATALOG_PATH).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  await rename(TEMP_PATH, CATALOG_PATH);
  await writeFile(PUBLIC_SNAPSHOT_PATH, serialized, 'utf8');

  const manifestContent = `${JSON.stringify({
    schemaVersion: 1,
    client: snapshot.client,
    catalogVersion: snapshot.catalogVersion,
    generatedAt: snapshot.generatedAt,
    contentHash: snapshot.contentHash,
    stats: snapshot.stats,
    completeness: snapshot.completeness,
    source: snapshot.source,
    hashAlgorithm: 'sha256-json-v1-excluding-generatedAt-catalogVersion-contentHash',
    snapshotUrl: './catalog.std.json',
  }, null, 2)}\n`;
  await writeFile(PUBLIC_MANIFEST_PATH, manifestContent, 'utf8');

  process.stdout.write(`[SUCCESS] 标记含 0 金变体装备 ${matchedNames.size} 件；catalogVersion=${snapshot.catalogVersion} hash=${contentHash}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
