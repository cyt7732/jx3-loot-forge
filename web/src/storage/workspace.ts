import {
  APP_VERSION,
  CUSTOM_SCOPE_ID,
  DEFAULT_FILTERS,
  getWorkspaceStorageKey,
  type GameClient,
} from '../domain/constants';
import { assertValidState, createInitialWorkspace, normalizeItemName } from '../domain/state';
import type { Workspace, WorkspaceFilters } from '../domain/types';

export const DEFAULT_WORKSPACE_UI: Readonly<Required<Workspace['ui']>> = Object.freeze({
  bulkPanelOpen: true,
  sidebarCollapsed: false,
  skipZeroPriceAutoSell: false,
});

function createDefaultFiltersCopy(): WorkspaceFilters {
  return {
    ...DEFAULT_FILTERS,
    categories: [...DEFAULT_FILTERS.categories],
    qualities: [...DEFAULT_FILTERS.qualities],
    slots: [...DEFAULT_FILTERS.slots],
  };
}

export const MAX_WORKSPACE_BACKUP_BYTES = 5 * 1024 * 1024;
export const MAX_DATA_PACK_BYTES = 25 * 1024 * 1024;

export function assertFileSizeWithinLimit(file: { size: number }, maxSize: number, label: string): void {
  if (file.size > maxSize) {
    const limitMb = Math.round(maxSize / (1024 * 1024));
    throw new Error(`${label}超过 ${limitMb} MiB 限制。`);
  }
}

export async function readWorkspaceBackupFile(
  file: { size: number; text: () => Promise<string> },
  catalogVersion: string,
): Promise<Workspace> {
  assertFileSizeWithinLimit(file, MAX_WORKSPACE_BACKUP_BYTES, '工作区备份');
  const text = await file.text();
  return importWorkspaceBackup(text, catalogVersion);
}

export function loadWorkspace(catalogVersion: string, client: GameClient = 'std'): Workspace {
  if (typeof window === 'undefined') return createInitialWorkspace(catalogVersion);
  const storageKey = getWorkspaceStorageKey(client);
  const raw = window.localStorage.getItem(storageKey);
  if (!raw) return createInitialWorkspace(catalogVersion);
  try {
    return validateWorkspace(JSON.parse(raw), catalogVersion);
  } catch (error) {
    const quarantineKey = `${storageKey}:corrupted:${Date.now()}`;
    let quarantined = false;
    try {
      window.localStorage.setItem(quarantineKey, raw);
      quarantined = true;
    } catch {
      quarantined = false;
    }
    if (quarantined) {
      throw new Error(`本地工作区数据异常（已自动隔离备份至 ${quarantineKey}）：${error instanceof Error ? error.message : String(error)}`);
    }
    throw new Error(`本地工作区数据异常（隔离备份写入失败，原存储数据仍保留）：${error instanceof Error ? error.message : String(error)}`);
  }
}

export function saveWorkspace(workspace: Workspace, client: GameClient = 'std'): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const validated = validateWorkspace(workspace, workspace.catalogVersion);
    const storageKey = getWorkspaceStorageKey(client);
    window.localStorage.setItem(storageKey, JSON.stringify(validated));
    return true;
  } catch (error) {
    console.error('保存工作区失败:', error);
    return false;
  }
}

export interface PersistenceNotification {
  tone: 'error' | 'warning' | 'success';
  message: string;
}

export interface WorkspaceInitResult {
  workspace: Workspace;
  persistenceEnabled: boolean;
}

export function handleWorkspaceInitialization(
  catalogVersion: string,
  onNotify?: (notif: PersistenceNotification) => void,
  client: GameClient = 'std',
): WorkspaceInitResult {
  try {
    const ws = loadWorkspace(catalogVersion, client);
    return { workspace: ws, persistenceEnabled: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onNotify?.({
      tone: 'error',
      message: `初始化加载失败：${message}。已启用只读保护，未覆盖本地存储。`,
    });
    return {
      workspace: createInitialWorkspace(catalogVersion),
      persistenceEnabled: false,
    };
  }
}

export function executeDebouncedSave(
  workspace: Workspace,
  persistenceEnabled: boolean,
  hydrated: boolean,
  onNotify?: (notif: PersistenceNotification) => void,
  client: GameClient = 'std',
): boolean {
  if (!hydrated || !persistenceEnabled) return false;
  const success = saveWorkspace(workspace, client);
  if (!success) {
    onNotify?.({
      tone: 'error',
      message: '工作区保存失败，请检查浏览器存储空间或隐私权限设置。',
    });
  }
  return success;
}

export function resetWorkspace(catalogVersion: string, client: GameClient = 'std'): Workspace {
  const next = createInitialWorkspace(catalogVersion);
  saveWorkspace(next, client);
  return next;
}

export function exportWorkspaceBackup(workspace: Workspace): string {
  const validated = validateWorkspace(workspace, workspace.catalogVersion);
  return JSON.stringify({
    format: 'jx3-loot-forge-workspace',
    exportedAt: new Date().toISOString(),
    workspace: validated,
  }, null, 2);
}

export function importWorkspaceBackup(text: string, catalogVersion: string): Workspace {
  if (new TextEncoder().encode(text).byteLength > MAX_WORKSPACE_BACKUP_BYTES) throw new Error('工作区备份超过 5 MiB 限制。');
  const parsed = JSON.parse(text) as { format?: unknown; workspace?: unknown };
  if (parsed.format !== 'jx3-loot-forge-workspace') throw new Error('不是剑网3掉落工坊工作区备份。');
  return validateWorkspace(parsed.workspace, catalogVersion);
}

export function validateWorkspace(value: unknown, catalogVersion: string): Workspace {
  if (!value || typeof value !== 'object') throw new Error('工作区结构无效。');
  const source = value as Partial<Workspace>;
  if (source.schemaVersion !== 1 || !Array.isArray(source.itemStates) || !Array.isArray(source.customItems)) {
    throw new Error('不支持的工作区版本。');
  }

  const ids = new Set<string>();
  const itemStates = source.itemStates.map((entry) => {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') throw new Error('工作区物品状态无效。');
    const id = normalizeItemName(entry[0]);
    if (ids.has(id)) throw new Error(`工作区包含重复物品：${id}`);
    ids.add(id);
    assertValidState(entry[1]);
    return [id, { ...entry[1] }] as Workspace['itemStates'][number];
  });

  return {
    schemaVersion: 1,
    appVersion: APP_VERSION,
    catalogVersion,
    initializedAt: typeof source.initializedAt === 'string' ? source.initializedAt : new Date().toISOString(),
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : new Date().toISOString(),
    itemStates,
    customItems: source.customItems.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string').map((item) => ({ ...item, id: normalizeItemName(item.id) })),
    customOverrides: Array.isArray(source.customOverrides) ? source.customOverrides.filter((id): id is string => typeof id === 'string').map(normalizeItemName) : [],
    selectedMapIds: (() => {
      const raw = Array.isArray(source.selectedMapIds) ? source.selectedMapIds.filter((id): id is number => Number.isSafeInteger(id)) : [CUSTOM_SCOPE_ID];
      if ((!source.appVersion || source.appVersion !== APP_VERSION) && !raw.includes(CUSTOM_SCOPE_ID)) {
        return [CUSTOM_SCOPE_ID, ...raw];
      }
      return raw;
    })(),
    selectedBossKeys: Array.isArray(source.selectedBossKeys) ? source.selectedBossKeys.filter((id): id is string => typeof id === 'string') : [],
    expandedGroups: Array.isArray(source.expandedGroups) ? source.expandedGroups.filter((id): id is string => typeof id === 'string') : [],
    favoriteScopes: Array.isArray(source.favoriteScopes) ? source.favoriteScopes
      .filter((scope) => scope && typeof scope.id === 'string' && typeof scope.name === 'string' && Array.isArray(scope.mapIds))
      .map((scope) => ({ ...scope, bossKeys: Array.isArray(scope.bossKeys) ? scope.bossKeys.filter((key): key is string => typeof key === 'string') : [] })) : [],
    filters: source.filters && typeof source.filters === 'object' && !Array.isArray(source.filters)
      ? { ...createDefaultFiltersCopy(), ...source.filters }
      : createDefaultFiltersCopy(),
    ui: source.ui && typeof source.ui === 'object' && !Array.isArray(source.ui)
      ? {
          ...DEFAULT_WORKSPACE_UI,
          ...source.ui,
          skipZeroPriceAutoSell: Boolean(source.ui.skipZeroPriceAutoSell),
        }
      : { ...DEFAULT_WORKSPACE_UI },
  };
}
