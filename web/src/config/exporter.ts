import { APP_NAME, APP_VERSION, AUTHOR, MANAGED_PATHS } from '../domain/constants';
import { assertValidState, compareCodePoints } from '../domain/state';
import type { ItemState } from '../domain/types';
import { encodeGbk } from '../encoding/gbk';

export type NamedState = { name: string; state: ItemState };

export type ExportFile = { filename: string; bytes: Uint8Array; text: string };

export type ExportFileKind = 'combined' | 'pickup' | 'sell';

export type ExportFileResult = {
  fingerprint: string;
  timestamp: string;
  file: ExportFile;
};

export type ExportBatch = {
  fingerprint: string;
  timestamp: string;
  combined: ExportFile;
  pickup: ExportFile;
  sell: ExportFile;
};

const PICKUP_SETTINGS: Array<{ path: string; value: string }> = [
  { path: MANAGED_PATHS.skipLoot, value: '__TARGET__' },
  { path: 'MY_GKPDoodad.bCustom', value: 'true' },
  { path: 'MY_GKPDoodad.bOpenLoot', value: 'true' },
  { path: 'MY_GKPDoodad.fNameScale', value: '1.1' },
  { path: 'MY_GKPDoodad.bReadInscriptionDoodad', value: 'true' },
  { path: 'MY_GKPDoodad.bOpenLootEvenFight', value: 'true' },
  { path: 'MY_GKPLoot.bAutoPickupFilterBookRead', value: 'false' },
  { path: 'MY_GKPDoodad.bQuestDoodad', value: 'true' },
  { path: 'MY_GKPDoodad.bShowName', value: 'true' },
  { path: 'MY_GKPLoot.bOn', value: 'true' },
  { path: 'MY_GKPLoot.bAutoPickupBook', value: 'true' },
  { path: 'MY_GKPLoot.bInBattlefield', value: 'true' },
  { path: 'MY_GKPLoot.bAutoPickupFilterBookHave', value: 'false' },
  { path: 'MY_GKPLoot.bInRaidDungeon', value: 'true' },
  { path: 'MY_GKPDoodad.bUnreadInscriptionDoodad', value: 'true' },
  { path: 'MY_GKPDoodad.bMiniFlag', value: 'true' },
  { path: 'MY_GKPLoot.bInTeamDungeon', value: 'true' },
  { path: 'MY_GKPDoodad.bAllDoodad', value: 'true' },
  { path: 'MY_GKPDoodad.szCustom', value: '"芙蓉出水宴|烧尾宴|玉笛谁家听落梅|二十四桥明月夜|同泽宴|同袍宴|水晶芙蓉宴|炼狱水煮鱼"' },
  { path: 'MY_GKPLoot.bInOtherMap', value: 'true' },
  { path: 'MY_GKPDoodad.bRecent', value: 'true' },
  { path: 'MY_GKPLoot.bAutoPickupQuality', value: 'true' },
  { path: 'MY_GKPLoot.bAutoPickupTaskItem', value: 'true' },
  // 注意：不导出 MY_GKPLoot.anchor 等纯界面偏好（拾取框锚点坐标），避免覆盖用户自己的界面布局
];

function quoteLua(value: string): string {
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw new Error(`字符串“${value}”包含控制字符。`);
  return `"${value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"`;
}

function serializeMap(names: string[], marker?: string): string {
  const sorted = [...new Set(names)].sort(compareCodePoints);
  const entries = marker ? [marker, ...sorted.filter((name) => name !== marker)] : sorted;
  return `{${entries.map((name) => `[${quoteLua(name)}]=true`).join(',')}}`;
}

function wrap(path: string, value: string): string {
  return `[${quoteLua(path)}]={d=${value},v=""}`;
}

const SHANGHAI_TIMESTAMP_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const PICKUP_ENTRY_TEMPLATES: ReadonlyArray<string | null> = PICKUP_SETTINGS.map((setting) => (
  setting.value === '__TARGET__' ? null : wrap(setting.path, setting.value)
));

const COMBINED_EXTRA_PICKUP_ENTRIES: readonly string[] = PICKUP_SETTINGS
  .filter((setting) => setting.path !== MANAGED_PATHS.skipLoot)
  .map((setting) => wrap(setting.path, setting.value));

function formatShanghaiTimestamp(now: Date): { marker: string; filename: string } {
  const parts = Object.fromEntries(SHANGHAI_TIMESTAMP_FORMATTER.formatToParts(now).map((part) => [part.type, part.value]));
  const date = `${parts.year}${parts.month}${parts.day}`;
  const time = `${parts.hour}${parts.minute}${parts.second}`;
  return { marker: `${date}_${time}`, filename: `${date}-${time}` };
}

export function createFingerprint(timestamp: string): string {
  return `『${APP_NAME}』 v${APP_VERSION} by ${AUTHOR} <${timestamp}>`;
}

function buildPickupFile(serializedSkipLoot: string, filenameTimestamp: string): ExportFile {
  const targetEntry = wrap(MANAGED_PATHS.skipLoot, serializedSkipLoot);
  const pickupEntries = PICKUP_ENTRY_TEMPLATES.map((entry) => entry ?? targetEntry);
  const text = `return {${pickupEntries.join(',')}}`;
  return {
    filename: `跳过拾取_${filenameTimestamp}.us.jx3dat`,
    text,
    bytes: encodeGbk(text),
  };
}

function buildSellFile(
  serializedAutoSell: string,
  serializedProtect: string,
  filenameTimestamp: string,
): ExportFile {
  const text = `return {${[
    wrap(MANAGED_PATHS.autoSell, serializedAutoSell),
    wrap(MANAGED_PATHS.protect, serializedProtect),
    wrap('MY_AutoSell.bEnable', 'true'),
  ].join(',')}}`;
  return {
    filename: `自动出售_${filenameTimestamp}.us.jx3dat`,
    text,
    bytes: encodeGbk(text),
  };
}

function buildCombinedFile(
  serializedSkipLoot: string,
  serializedAutoSell: string,
  serializedProtect: string,
  filenameTimestamp: string,
): ExportFile {
  const text = `return {${[
    wrap(MANAGED_PATHS.skipLoot, serializedSkipLoot),
    wrap(MANAGED_PATHS.autoSell, serializedAutoSell),
    wrap(MANAGED_PATHS.protect, serializedProtect),
    wrap('MY_AutoSell.bEnable', 'true'),
    ...COMBINED_EXTRA_PICKUP_ENTRIES,
  ].join(',')}}`;
  return {
    filename: `掉落工坊_综合配置_${filenameTimestamp}.us.jx3dat`,
    text,
    bytes: encodeGbk(text),
  };
}

export function buildExportFile(
  namedStates: NamedState[],
  kind: ExportFileKind,
  now = new Date(),
): ExportFileResult {
  const collectSkipLoot = kind === 'combined' || kind === 'pickup';
  const collectSell = kind === 'combined' || kind === 'sell';
  const skipLoot: string[] = [];
  const autoSell: string[] = [];
  const protect: string[] = [];

  for (const entry of namedStates) {
    assertValidState(entry.state);
    if (collectSkipLoot && entry.state.skipLoot) skipLoot.push(entry.name);
    if (collectSell) {
      if (entry.state.autoSell) autoSell.push(entry.name);
      if (entry.state.protect) protect.push(entry.name);
    }
  }

  const { marker: markerTimestamp, filename: filenameTimestamp } = formatShanghaiTimestamp(now);
  const fingerprint = createFingerprint(markerTimestamp);

  let file: ExportFile;
  if (kind === 'pickup') {
    file = buildPickupFile(serializeMap(skipLoot, fingerprint), filenameTimestamp);
  } else if (kind === 'sell') {
    file = buildSellFile(
      serializeMap(autoSell, fingerprint),
      serializeMap(protect),
      filenameTimestamp,
    );
  } else {
    file = buildCombinedFile(
      serializeMap(skipLoot, fingerprint),
      serializeMap(autoSell, fingerprint),
      serializeMap(protect),
      filenameTimestamp,
    );
  }

  return {
    fingerprint,
    timestamp: markerTimestamp,
    file,
  };
}

export function buildExportBatch(namedStates: NamedState[], now = new Date()): ExportBatch {
  const skipLoot: string[] = [];
  const autoSell: string[] = [];
  const protect: string[] = [];

  for (const entry of namedStates) {
    assertValidState(entry.state);
    if (entry.state.skipLoot) skipLoot.push(entry.name);
    if (entry.state.autoSell) autoSell.push(entry.name);
    if (entry.state.protect) protect.push(entry.name);
  }

  const { marker: markerTimestamp, filename: filenameTimestamp } = formatShanghaiTimestamp(now);
  const fingerprint = createFingerprint(markerTimestamp);
  const serializedSkipLoot = serializeMap(skipLoot, fingerprint);
  const serializedAutoSell = serializeMap(autoSell, fingerprint);
  const serializedProtect = serializeMap(protect);

  return {
    fingerprint,
    timestamp: markerTimestamp,
    combined: buildCombinedFile(serializedSkipLoot, serializedAutoSell, serializedProtect, filenameTimestamp),
    pickup: buildPickupFile(serializedSkipLoot, filenameTimestamp),
    sell: buildSellFile(serializedAutoSell, serializedProtect, filenameTimestamp),
  };
}
