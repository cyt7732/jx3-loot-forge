import { useCallback, useEffect, useRef, useState } from 'react';
import { catalogSnapshot, loadCatalogSnapshot } from '../../catalog';
import { CLIENT_STORAGE_KEY, type GameClient } from '../../domain/constants';
import { createInitialWorkspace } from '../../domain/state';
import type { CatalogSnapshot, Workspace } from '../../domain/types';
import {
  clearCatalogOverride,
  loadCatalogOverride,
  parseCatalogDataPack,
  saveCatalogOverride,
  selectCatalogSnapshot,
} from '../../storage/catalog';
import {
  assertFileSizeWithinLimit,
  executeDebouncedSave,
  handleWorkspaceInitialization,
  MAX_DATA_PACK_BYTES,
  saveWorkspace,
  type PersistenceNotification,
  type WorkspaceInitResult,
} from '../../storage/workspace';
import type { Toast } from '../types';

export const DEBOUNCED_SAVE_DELAY_MS = 300;

export function readStoredClient(): GameClient {
  if (typeof window === 'undefined') return 'std';
  try {
    const saved = localStorage.getItem(CLIENT_STORAGE_KEY) as GameClient | null;
    return saved === 'origin' ? 'origin' : 'std';
  } catch {
    return 'std';
  }
}

export function persistClientSelection(targetClient: GameClient): void {
  try {
    localStorage.setItem(CLIENT_STORAGE_KEY, targetClient);
  } catch {
    // 忽略本地存储写入异常
  }
  try {
    document.documentElement.setAttribute('data-client', targetClient);
  } catch {
    // 忽略 DOM 属性同步异常
  }
}

export type CatalogCommitPayload = {
  client: GameClient;
  embeddedSnapshot: CatalogSnapshot;
  activeSnapshot: CatalogSnapshot;
  workspace: Workspace;
  persistenceEnabled: boolean;
};

export type SwitchClientSnapshot = {
  currentClient: GameClient;
  workspace: Workspace;
  hydrated: boolean;
  persistenceEnabled: boolean;
};

export type SwitchClientResult =
  | { status: 'noop' }
  | { status: 'switched'; client: GameClient }
  | { status: 'stale' }
  | { status: 'error'; error: unknown };

export type CatalogSessionCoordinatorDeps = {
  initialClient: GameClient;
  loadCatalogSnapshot: (client: GameClient) => Promise<CatalogSnapshot>;
  loadCatalogOverride: (client: GameClient) => Promise<CatalogSnapshot | null>;
  selectCatalogSnapshot: typeof selectCatalogSnapshot;
  handleWorkspaceInitialization: (
    catalogVersion: string,
    onNotify?: (notif: PersistenceNotification) => void,
    client?: GameClient,
  ) => WorkspaceInitResult;
  saveWorkspace: (workspace: Workspace, client: GameClient) => boolean;
  executeDebouncedSave: (
    workspace: Workspace,
    persistenceEnabled: boolean,
    hydrated: boolean,
    onNotify?: (notif: PersistenceNotification) => void,
    client?: GameClient,
  ) => boolean;
  persistClientSelection: (client: GameClient) => void;
  onCommit: (payload: CatalogCommitPayload) => void;
  onSwitchingChange: (isSwitching: boolean) => void;
  onResetTransientState: () => void;
  onNotify: (toast: NonNullable<Toast>) => void;
  debounceMs?: number;
  setTimer?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
};

export type CatalogSessionCoordinator = {
  activate: () => void;
  deactivate: () => void;
  beginInitialLoad: () => number;
  isCurrentSeq: (seq: number) => boolean;
  getCommittedClient: () => GameClient;
  getIsSwitching: () => boolean;
  cancelDebouncedSave: () => void;
  scheduleDebouncedSave: (
    workspace: Workspace,
    persistenceEnabled: boolean,
    hydrated: boolean,
    client: GameClient,
  ) => void;
  switchClient: (targetClient: GameClient, snapshot: SwitchClientSnapshot) => Promise<SwitchClientResult>;
};

/**
 * 跨客户端切换与防抖持久化协调器（框架无关，可直接单测）：
 * 1. 使用单调递增序号 switchSeq 隔离并发请求，快速连点 std -> origin -> std 时仅最新一次生效；
 * 2. 切端开始时立即落盘旧端工作区、取消待执行防抖定时器并暂停自动保存；
 * 3. 等新端数据包与工作区全部就绪后再同一批次提交 client / snapshot / workspace / persistenceEnabled，
 *    彻底杜绝旧客户端 workspace 写入新客户端 localStorage；
 * 4. 切端成功后回调清理临时 UI 状态（undoWorkspace / expandedCategory / drawerQuery / drawerPage / importDraft / focusedScope）。
 */
export function createCatalogSessionCoordinator(deps: CatalogSessionCoordinatorDeps): CatalogSessionCoordinator {
  const debounceMs = deps.debounceMs ?? DEBOUNCED_SAVE_DELAY_MS;
  const setTimer = deps.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id));

  let active = true;
  let switchSeq = 0;
  let committedClient: GameClient = deps.initialClient;
  let isSwitching = false;
  let pendingClient: GameClient | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const cancelDebouncedSave = () => {
    if (debounceTimer !== null) {
      clearTimer(debounceTimer);
      debounceTimer = null;
    }
  };

  return {
    activate() {
      active = true;
    },

    deactivate() {
      active = false;
      cancelDebouncedSave();
    },

    beginInitialLoad() {
      switchSeq += 1;
      return switchSeq;
    },

    isCurrentSeq(seq: number) {
      return active && seq === switchSeq;
    },

    getCommittedClient() {
      return committedClient;
    },

    getIsSwitching() {
      return isSwitching;
    },

    cancelDebouncedSave,

    scheduleDebouncedSave(workspace, persistenceEnabled, hydrated, client) {
      cancelDebouncedSave();
      if (!active || isSwitching || !hydrated || !persistenceEnabled || client !== committedClient) {
        return;
      }
      const scheduledSeq = switchSeq;
      debounceTimer = setTimer(() => {
        debounceTimer = null;
        if (!active || isSwitching || scheduledSeq !== switchSeq || client !== committedClient) {
          return;
        }
        deps.executeDebouncedSave(workspace, persistenceEnabled, hydrated, deps.onNotify, client);
      }, debounceMs);
    },

    async switchClient(targetClient, snapshot) {
      if (!active) return { status: 'stale' };
      if (!isSwitching && targetClient === committedClient) return { status: 'noop' };
      if (isSwitching && targetClient === pendingClient) return { status: 'noop' };

      cancelDebouncedSave();
      const wasSwitching = isSwitching;
      if (!wasSwitching && snapshot.hydrated && snapshot.persistenceEnabled && snapshot.currentClient === committedClient) {
        deps.saveWorkspace(snapshot.workspace, committedClient);
      }

      switchSeq += 1;
      const seq = switchSeq;
      isSwitching = true;
      pendingClient = targetClient;
      deps.onSwitchingChange(true);

      try {
        const [nextEmbedded, nextOverride] = await Promise.all([
          deps.loadCatalogSnapshot(targetClient),
          deps.loadCatalogOverride(targetClient).catch(() => null),
        ]);
        if (!active || seq !== switchSeq) {
          return { status: 'stale' };
        }

        // 与启动路径保持一致：导入的数据包若比内置数据新，同样优先生效
        const selection = deps.selectCatalogSnapshot(nextEmbedded, nextOverride);
        const { workspace: restoredWorkspace, persistenceEnabled: isPersistent } = deps.handleWorkspaceInitialization(
          selection.snapshot.catalogVersion,
          deps.onNotify,
          targetClient,
        );
        const nextWorkspace = selection.usedOverride
          ? { ...restoredWorkspace, catalogVersion: selection.snapshot.catalogVersion, updatedAt: new Date().toISOString() }
          : restoredWorkspace;

        isSwitching = false;
        pendingClient = null;
        committedClient = targetClient;
        deps.persistClientSelection(targetClient);
        deps.onCommit({
          client: targetClient,
          embeddedSnapshot: nextEmbedded,
          activeSnapshot: selection.snapshot,
          workspace: nextWorkspace,
          persistenceEnabled: isPersistent,
        });
        deps.onResetTransientState();
        deps.onNotify({
          tone: 'success',
          message: `已切换至「${targetClient === 'origin' ? '缘起怀旧服' : '旗舰正式服'}」数据`,
        });
        return { status: 'switched', client: targetClient };
      } catch (error) {
        if (!active || seq !== switchSeq) {
          return { status: 'stale' };
        }
        isSwitching = false;
        pendingClient = null;
        deps.onSwitchingChange(false);
        deps.onNotify({
          tone: 'error',
          message: `切换客户端失败：${error instanceof Error ? error.message : String(error)}`,
        });
        return { status: 'error', error };
      }
    },
  };
}

export type UseCatalogSessionOptions = {
  onNotify: (toast: NonNullable<Toast>) => void;
  onResetTransientState: () => void;
  onCloseDialog: () => void;
  onBeforeSwitchClient?: () => void;
};

export function useCatalogSession({
  onNotify,
  onResetTransientState,
  onCloseDialog,
  onBeforeSwitchClient,
}: UseCatalogSessionOptions) {
  const [initialClient] = useState<GameClient>(readStoredClient);
  const [client, setClient] = useState<GameClient>(initialClient);
  const [activeSnapshot, setActiveSnapshot] = useState<CatalogSnapshot>(catalogSnapshot);
  const [embeddedSnapshot, setEmbeddedSnapshot] = useState<CatalogSnapshot | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>(() => createInitialWorkspace(catalogSnapshot.catalogVersion));
  const [hydrated, setHydrated] = useState(false);
  const [persistenceEnabled, setPersistenceEnabled] = useState(false);
  const [catalogIndexed, setCatalogIndexed] = useState(false);
  const [isSwitchingClient, setIsSwitchingClient] = useState(false);

  const onNotifyRef = useRef(onNotify);
  const onResetTransientStateRef = useRef(onResetTransientState);
  const onCloseDialogRef = useRef(onCloseDialog);
  const onBeforeSwitchClientRef = useRef(onBeforeSwitchClient);

  useEffect(() => {
    onNotifyRef.current = onNotify;
    onResetTransientStateRef.current = onResetTransientState;
    onCloseDialogRef.current = onCloseDialog;
    onBeforeSwitchClientRef.current = onBeforeSwitchClient;
  }, [onNotify, onResetTransientState, onCloseDialog, onBeforeSwitchClient]);

  const [coordinator] = useState<CatalogSessionCoordinator>(() => createCatalogSessionCoordinator({
    initialClient,
    loadCatalogSnapshot,
    loadCatalogOverride,
    selectCatalogSnapshot,
    handleWorkspaceInitialization,
    saveWorkspace,
    executeDebouncedSave,
    persistClientSelection,
    onCommit: (payload) => {
      setClient(payload.client);
      setEmbeddedSnapshot(payload.embeddedSnapshot);
      setActiveSnapshot(payload.activeSnapshot);
      setWorkspace(payload.workspace);
      setPersistenceEnabled(payload.persistenceEnabled);
      setHydrated(true);
      setCatalogIndexed(true);
      setIsSwitchingClient(false);
    },
    onSwitchingChange: setIsSwitchingClient,
    onResetTransientState: () => onResetTransientStateRef.current(),
    onNotify: (toast) => onNotifyRef.current(toast),
  }));

  useEffect(() => {
    coordinator.activate();
    return () => {
      coordinator.deactivate();
    };
  }, [coordinator]);

  useEffect(() => {
    try {
      document.documentElement.setAttribute('data-client', client);
    } catch {
      // 忽略 DOM 属性同步异常
    }
  }, [client]);

  useEffect(() => {
    const handleCatalogUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<{ client: GameClient; catalogVersion: string; snapshot: CatalogSnapshot }>;
      if (customEvent.detail?.client === client) {
        onNotifyRef.current({
          tone: 'success',
          message: `官方数据包已静默升级至「${customEvent.detail.catalogVersion}」，刷新页面即可应用最新数据。`,
        });
      }
    };
    window.addEventListener('jx3-catalog-updated', handleCatalogUpdated);
    return () => window.removeEventListener('jx3-catalog-updated', handleCatalogUpdated);
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    let cancelIndexing: () => void = () => undefined;
    const initSeq = coordinator.beginInitialLoad();

    const initialize = async () => {
      try {
        const [embedded, override] = await Promise.all([
          loadCatalogSnapshot(initialClient),
          loadCatalogOverride(initialClient).catch(() => null),
        ]);
        if (cancelled || !coordinator.isCurrentSeq(initSeq)) return;
        const selection = selectCatalogSnapshot(embedded, override);
        setEmbeddedSnapshot(embedded);
        setActiveSnapshot(selection.snapshot);
        const { workspace: restoredWorkspace, persistenceEnabled: isPersistent } = handleWorkspaceInitialization(
          selection.snapshot.catalogVersion,
          (notif) => onNotifyRef.current(notif),
          initialClient,
        );
        setWorkspace(selection.usedOverride
          ? { ...restoredWorkspace, catalogVersion: selection.snapshot.catalogVersion, updatedAt: new Date().toISOString() }
          : restoredWorkspace);
        setPersistenceEnabled(isPersistent);
        setHydrated(true);

        const markIndexed = () => {
          if (!cancelled && coordinator.isCurrentSeq(initSeq)) setCatalogIndexed(true);
        };
        if (typeof window.requestIdleCallback === 'function') {
          const idle = window.requestIdleCallback(markIndexed, { timeout: 150 });
          cancelIndexing = () => window.cancelIdleCallback(idle);
        } else {
          const idle = window.setTimeout(markIndexed, 0);
          cancelIndexing = () => window.clearTimeout(idle);
        }
      } catch (error) {
        if (!cancelled && coordinator.isCurrentSeq(initSeq)) {
          // On catalog initialization failure, DO NOT enable persistence to prevent wiping user's localStorage
          setPersistenceEnabled(false);
          setHydrated(true);
          onNotifyRef.current({
            tone: 'error',
            message: `初始化加载失败：${error instanceof Error ? error.message : String(error)}。已启用只读保护，未覆盖本地存储。`,
          });
        }
      }
    };

    void initialize();
    return () => {
      cancelled = true;
      cancelIndexing();
    };
  }, [coordinator, initialClient]);

  useEffect(() => {
    if (!hydrated || !persistenceEnabled || isSwitchingClient) {
      coordinator.cancelDebouncedSave();
      return;
    }
    coordinator.scheduleDebouncedSave(workspace, persistenceEnabled, hydrated, client);
    return () => {
      coordinator.cancelDebouncedSave();
    };
  }, [coordinator, workspace, hydrated, persistenceEnabled, client, isSwitchingClient]);

  const switchClient = useCallback(async (targetClient: GameClient) => {
    onBeforeSwitchClientRef.current?.();
    await coordinator.switchClient(targetClient, {
      currentClient: client,
      workspace,
      hydrated,
      persistenceEnabled,
    });
  }, [coordinator, client, workspace, hydrated, persistenceEnabled]);

  const activateCatalog = useCallback(async (targetClient: GameClient, snapshot: CatalogSnapshot, message: string) => {
    await saveCatalogOverride(targetClient, snapshot);
    if (coordinator.getCommittedClient() !== targetClient || coordinator.getIsSwitching()) return;
    setActiveSnapshot(snapshot);
    setCatalogIndexed(true);
    setWorkspace((current) => ({ ...current, catalogVersion: snapshot.catalogVersion, updatedAt: new Date().toISOString() }));
    onCloseDialogRef.current();
    onNotifyRef.current({ tone: 'success', message });
  }, [coordinator]);

  const importDataPackFile = useCallback(async (file: File) => {
    const targetClient = client;
    try {
      assertFileSizeWithinLimit(file, MAX_DATA_PACK_BYTES, '数据包');
      const snapshot = await parseCatalogDataPack(await file.text(), targetClient);
      await activateCatalog(targetClient, snapshot, `数据目录已更新到 ${snapshot.catalogVersion}。`);
    } catch (error) {
      onNotifyRef.current({ tone: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }, [activateCatalog, client]);

  const checkCatalogUpdate = useCallback(async () => {
    const targetClient = client;
    const currentHash = activeSnapshot.contentHash;
    try {
      if (window.location.protocol === 'file:') {
        throw new Error('离线版默认不联网；请下载数据包后使用“导入数据包”。');
      }
      const manifestUrl = new URL(`./data/manifest.${targetClient}.json`, window.location.href);
      const manifestResponse = await fetch(manifestUrl, { cache: 'no-store' });
      if (!manifestResponse.ok) throw new Error(`更新清单请求失败（HTTP ${manifestResponse.status}）。`);
      const manifest = await manifestResponse.json() as { contentHash?: string; catalogVersion?: string; snapshotUrl?: string };
      if (coordinator.getCommittedClient() !== targetClient || coordinator.getIsSwitching()) return;
      if (manifest.contentHash === currentHash) {
        onNotifyRef.current({ tone: 'success', message: '当前已经是最新数据目录。' });
        return;
      }
      if (!manifest.snapshotUrl || !window.confirm(`发现数据目录 ${manifest.catalogVersion ?? '新版本'}，现在下载并校验吗？`)) return;
      const snapshotResponse = await fetch(new URL(manifest.snapshotUrl, manifestUrl), { cache: 'no-store' });
      if (!snapshotResponse.ok) throw new Error(`数据包请求失败（HTTP ${snapshotResponse.status}）。`);
      const snapshot = await parseCatalogDataPack(await snapshotResponse.text(), targetClient);
      await activateCatalog(targetClient, snapshot, `数据目录已更新到 ${snapshot.catalogVersion}。`);
    } catch (error) {
      onNotifyRef.current({ tone: 'warning', message: error instanceof Error ? error.message : String(error) });
    }
  }, [activateCatalog, activeSnapshot.contentHash, client, coordinator]);

  const restoreEmbeddedCatalog = useCallback(async () => {
    if (!embeddedSnapshot) return;
    const targetClient = client;
    const targetEmbedded = embeddedSnapshot;
    await clearCatalogOverride(targetClient);
    if (coordinator.getCommittedClient() !== targetClient || coordinator.getIsSwitching()) return;
    setActiveSnapshot(targetEmbedded);
    setCatalogIndexed(true);
    setWorkspace((current) => ({ ...current, catalogVersion: targetEmbedded.catalogVersion, updatedAt: new Date().toISOString() }));
    onNotifyRef.current({ tone: 'success', message: '已恢复随离线包附带的数据目录。' });
  }, [client, coordinator, embeddedSnapshot]);

  return {
    client,
    activeSnapshot,
    embeddedSnapshot,
    workspace,
    setWorkspace,
    hydrated,
    persistenceEnabled,
    catalogIndexed,
    isSwitchingClient,
    switchClient,
    importDataPackFile,
    checkCatalogUpdate,
    restoreEmbeddedCatalog,
  };
}
