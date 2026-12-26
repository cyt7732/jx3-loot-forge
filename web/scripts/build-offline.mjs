import { cp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import zlib from 'node:zlib';
import { build } from 'vite';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = resolve(SCRIPT_DIR, '..');
const TEMP_DIR = resolve(PROJECT_DIR, 'dist/offline-temp');
const FINAL_DIR = resolve(PROJECT_DIR, 'dist/offline');
const TEMP_HTML = resolve(TEMP_DIR, 'offline/index.html');
const FINAL_HTML = resolve(FINAL_DIR, 'index.html');

function localAssetPath(reference) {
  const normalized = reference.replace(/^\.\//u, '').replace(/^\//u, '');
  const targetPath = resolve(dirname(TEMP_HTML), normalized);
  const rel = relative(TEMP_DIR, targetPath);
  if (rel.startsWith('..') || resolve(TEMP_DIR, rel) !== targetPath) throw new Error(`Unsafe asset path: ${reference}`);
  return targetPath;
}

await build({ configFile: resolve(PROJECT_DIR, 'vite.offline.config.ts') });
let html = await readFile(TEMP_HTML, 'utf8');
const stylesheetMatch = html.match(/<link rel="stylesheet"[^>]*href="(?!(?:https?:)?\/\/)([^"]+)"[^>]*>/u);
if (!stylesheetMatch) throw new Error('Offline build did not produce a bundled stylesheet.');
const css = await readFile(localAssetPath(stylesheetMatch[1]), 'utf8');
html = html.replace(stylesheetMatch[0], () => `<style>${css.replace(/<\/style/giu, '<\\/style')}</style>`);
const scriptMatch = html.match(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/u);
if (!scriptMatch) throw new Error('Offline build did not produce one module script.');
const javascript = await readFile(localAssetPath(scriptMatch[1]), 'utf8');
let inlinedJs = javascript;
if (inlinedJs.includes('./logo.jpg')) {
  const logoBuffer = await readFile(resolve(PROJECT_DIR, 'src/assets/logo.jpg'));
  const logoBase64 = `data:image/jpeg;base64,${logoBuffer.toString('base64')}`;
  inlinedJs = inlinedJs.replace(/(["'`])\.\/logo\.jpg\1/gu, JSON.stringify(logoBase64));
  if (inlinedJs.includes('./logo.jpg')) throw new Error('Offline build failed to inline logo asset.');
}
html = html.replace(scriptMatch[0], () => `<script type="module">${inlinedJs.replace(/<\/script/giu, '<\\/script')}</script>`);
const faviconBuffer = await readFile(resolve(PROJECT_DIR, 'public/favicon.svg'));
const faviconBase64 = `data:image/svg+xml;base64,${faviconBuffer.toString('base64')}`;
html = html.replace(/<link rel="icon"[^>]*>/u, `<link rel="icon" type="image/svg+xml" href="${faviconBase64}" />`);
const CATALOG_STD_PATH = resolve(PROJECT_DIR, 'src/catalog/catalog.std.json');
const CATALOG_ORIGIN_PATH = resolve(PROJECT_DIR, 'src/catalog/catalog.origin.json');

// 单文件体积红线：jx3box 上传上限 30MB。gzip+base64 内联可把目录数据压到
// 原始 JSON 的 10% 左右；应用端 decodeCatalogPayload 按 `gz:` 前缀透明解压。
// base64 字符集不含 `<`，无需 HTML 转义。
function toEmbeddedPayload(catalogText) {
  return `gz:${zlib.gzipSync(Buffer.from(catalogText, 'utf8'), { level: 9 }).toString('base64')}`;
}

const catalogStd = await readFile(CATALOG_STD_PATH, 'utf8');
let scriptsToInject = `<script id="jx3-catalog-data-std" type="application/json">${toEmbeddedPayload(catalogStd)}</script>`;

try {
  const catalogOrigin = await readFile(CATALOG_ORIGIN_PATH, 'utf8');
  scriptsToInject += `<script id="jx3-catalog-data-origin" type="application/json">${toEmbeddedPayload(catalogOrigin)}</script>`;
} catch (error) {
  process.stderr.write(`Note: catalog.origin.json omitted from offline bundle: ${error.message}\n`);
}

html = html.replace('<div id="root"></div>', `${scriptsToInject}<div id="root"></div>`);
const inlineMarker = '<script type="module">';
const inlineStart = html.indexOf(inlineMarker);
const inlineEnd = html.indexOf('</script>', inlineStart);
if (inlineStart < 0 || inlineEnd <= inlineStart) throw new Error('Offline HTML does not contain one inline module script.');
const inlineJavaScript = html.slice(inlineStart + inlineMarker.length, inlineEnd);
new Script(inlineJavaScript, { filename: 'offline-inline.js' });
if (!html.includes('<div id="root"></div>')) throw new Error('Offline HTML is missing its root element.');

const ROOT_HTML = resolve(PROJECT_DIR, '../jx3-loot-forge.html');

/**
 * Windows 上同一进程刚写完目录后 rename 偶尔会因残留句柄 / 杀毒扫描报 EPERM，
 * 先用短退避重试，仍失败则退化为「拷贝 + 尽力删除」，保证产物一定能落盘。
 */
async function moveDirectory(source, target) {
  const retryableCodes = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rename(source, target);
      return 'rename';
    } catch (error) {
      if (!retryableCodes.has(error.code)) throw error;
      if (attempt === 4) break;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 120 * (2 ** attempt)));
    }
  }
  await cp(source, target, { recursive: true });
  await rm(source, { recursive: true, force: true }).catch(() => undefined);
  return 'copy';
}

await rm(FINAL_DIR, { recursive: true, force: true });
const moveMode = await moveDirectory(TEMP_DIR, FINAL_DIR);
if (moveMode === 'copy') process.stdout.write('Note: offline output moved by copy fallback (Windows rename lock).\n');
await writeFile(FINAL_HTML, html, 'utf8');
await writeFile(ROOT_HTML, html, 'utf8');
await rm(resolve(FINAL_DIR, 'assets'), { recursive: true, force: true });
await rm(resolve(FINAL_DIR, 'offline'), { recursive: true, force: true });
process.stdout.write(`${FINAL_HTML} (${Buffer.byteLength(html).toLocaleString('en-US')} bytes)\n`);
process.stdout.write(`${ROOT_HTML} (Root single-file offline copy synced)\n`);