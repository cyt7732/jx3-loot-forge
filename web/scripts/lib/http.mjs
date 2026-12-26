import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIB_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(LIB_DIR, '../../..');
const VERSION_PATH = resolve(REPO_ROOT, 'VERSION.json');

const versionInfo = JSON.parse(readFileSync(VERSION_PATH, 'utf8'));

export const APP_VERSION = typeof versionInfo.appVersion === 'string' && versionInfo.appVersion
  ? versionInfo.appVersion
  : '0.0.0';
export const DEFAULT_BASE_URL = 'https://node.jx3box.com';
export const DEFAULT_USER_AGENT = `JX3-Loot-Forge/${APP_VERSION}`;

export function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

export async function fetchJson(path, options = {}) {
  const {
    baseUrl = DEFAULT_BASE_URL,
    userAgent = DEFAULT_USER_AGENT,
    timeoutMs = 20_000,
    maxRetries = 4,
  } = typeof options === 'number' ? {} : options;
  const attempt = typeof options === 'number' ? options : (options._attempt ?? 0);
  const url = /^https?:\/\//iu.test(path) ? path : `${baseUrl}${path}`;

  let response;
  try {
    response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': userAgent },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (attempt < maxRetries) {
      await sleep(500 * (2 ** attempt) + Math.random() * 250);
      return fetchJson(path, { baseUrl, userAgent, timeoutMs, maxRetries, _attempt: attempt + 1 });
    }
    throw error;
  }

  if (!response.ok) {
    if ((response.status === 408 || response.status === 429 || response.status >= 500) && attempt < maxRetries) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : 500 * (2 ** attempt) + Math.random() * 250;
      await sleep(delay);
      return fetchJson(path, { baseUrl, userAgent, timeoutMs, maxRetries, _attempt: attempt + 1 });
    }
    throw new Error(`${path} returned HTTP ${response.status}`);
  }

  const value = await response.json();
  if (value && typeof value === 'object' && !Array.isArray(value) && value.code && value.msg) {
    throw new Error(`${path} returned business error ${value.code}: ${value.msg}`);
  }
  return value;
}

export async function mapPool(values, worker, concurrency = 4) {
  if (!Array.isArray(values) || values.length === 0) return [];
  const output = new Array(values.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, values.length));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await worker(values[index], index);
    }
  }));
  return output;
}
