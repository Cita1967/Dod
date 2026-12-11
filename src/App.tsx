import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api/tauri";
import type { ResizeDirection } from "./api/tauri";
import { GroupBar } from "./components/GroupBar";
import { HeaderBar } from "./components/HeaderBar";
import {
  CloseConfirmModal,
  DeleteGroupModal,
  ExportModal,
  ImportModal,
} from "./components/Modals";
import { QuickAddBar } from "./components/QuickAddBar";
import { SettingsModal } from "./components/SettingsModal";
import { TaskList } from "./components/TaskList";
import type {
  AppData,
  CloseAction,
  Group,
  LayerMode,
  ShortcutStatus,
  StorageInfo,
  SyncStatus,
  Task,
  ThemeMode,
  ToastItem,
  WebDavConfig,
} from "./types";

function mergeById<T extends { id: string; updated_at: number }>(local: T[], incoming: T[]): T[] {
  const map = new Map<string, T>();
  local.forEach((item) => map.set(item.id, item));
  incoming.forEach((item) => {
    const cur = map.get(item.id);
    if (!cur || item.updated_at >= cur.updated_at) map.set(item.id, item);
  });
  return Array.from(map.values());
}

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    state: "disabled",
    message: "",
    lastSyncAt: null,
  });
  const [shortcutStatus, setShortcutStatus] = useState<ShortcutStatus>({
    quickAdd: "Alt+N",
    quickAddOk: true,
    quickAddError: null,
    unlock: "Alt+Shift+L",
    unlockOk: true,
    unlockError: null,
  });
  const [autostart, setAutostart] = useState(false);
  const [storageInfo, setStorageInfo] = useState<StorageInfo>({
    currentDir: ".\\data",
    dataFilePath: ".\\data\\data.json",
    defaultDir: ".\\data",
    isCustom: false,
    isPortableDefault: true,
  });

  // Ephemeral UI state
  const [isSilent, setIsSilent] = useState(false);
  const [previewOpacity, setPreviewOpacity] = useState<number | null>(null);
  const [openPopover, setOpenPopover] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [quickGroupOverride, setQuickGroupOverride] = useState<string | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [hoveredDropGroupId, setHoveredDropGroupId] = useState<string | null>(null);
  const [pendingDeleteGroupId, setPendingDeleteGroupId] = useState<string | null>(null);
  const [exportModal, setExportModal] = useState<{ format: "json" | "markdown"; content: string } | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // 1.2s Anti-misclick completion buffer
  const [pendingCompleteIds, setPendingCompleteIds] = useState<Set<string>>(new Set());
  const pendingTimersRef = useRef<Map<string, number>>(new Map());
  const silentTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const geomTimerRef = useRef<number | null>(null);
  const quickInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  const dataRef = useRef<AppData | null>(null);
  dataRef.current = data;

  const showToast = useCallback(
    (
      message: string,
      options?: {
        duration?: number;
        tone?: "default" | "amber" | "blue";
        actionLabel?: string;
        onAction?: () => void;
      }
    ) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const item: ToastItem = {
        id,
        message,
        tone: options?.tone ?? "default",
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      };
      setToasts((prev) => [...prev.slice(-2), item]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, options?.duration ?? 2200);
    },
    []
  );

  // Debounced atomic persistence
  const persistData = useCallback((next: AppData) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      api.saveAppData(next).catch((err) => console.error("saveAppData failed:", err));
    }, 120);
  }, []);

  const mutateData = useCallback(
    (updater: (prev: AppData) => AppData) => {
      setData((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        persistData(next);
        return next;
      });
    },
    [persistData]
  );

  // Silent mode scheduling (2s leave -> silent; enter -> wake within 150ms)
  const wakePanel = useCallback(() => {
    if (silentTimerRef.current) {
      window.clearTimeout(silentTimerRef.current);
      silentTimerRef.current = null;
    }
    setIsSilent(false);
  }, []);

  const scheduleSilentMode = useCallback(
    (immediate = false) => {
      if (silentTimerRef.current) {
        window.clearTimeout(silentTimerRef.current);
      }
      const cur = dataRef.current;
      if (!cur || !cur.panel.autoSilent || cur.panel.isPassthrough) return;
      const delay = immediate ? 150 : 2000;
      silentTimerRef.current = window.setTimeout(() => {
        const activeEl = document.activeElement;
        const isEditing =
          panelRef.current?.contains(activeEl) &&
          (activeEl?.tagName === "INPUT" || activeEl?.tagName === "TEXTAREA");
        if (
          isEditing ||
          openPopover ||
          settingsOpen ||
          closeModalOpen ||
          importModalOpen ||
          expandedTaskId ||
          pendingDeleteGroupId ||
          exportModal
        ) {
          return;
        }
        setIsSilent(true);
      }, delay);
    },
    [
      openPopover,
      settingsOpen,
      closeModalOpen,
      importModalOpen,
      expandedTaskId,
      pendingDeleteGroupId,
      exportModal,
    ]
  );

  const handleReportLockRect = useCallback(
    (rect: { x: number; y: number; width: number; height: number }) => {
      api.setLockButtonRect(rect.x, rect.y, rect.width, rect.height).catch(() => {});
    },
    []
  );

  // Initial load & Tauri event bindings
  useEffect(() => {
    let unlistenBounds: (() => void) | undefined;
    let unlistenQuickAdd: (() => void) | undefined;
    let unlistenUnlocked: (() => void) | undefined;
    let unlistenAutostart: (() => void) | undefined;
    let unlistenSyncStatus: (() => void) | undefined;
    let unlistenDataSynced: (() => void) | undefined;

    (async () => {
      const [loaded, scStatus, autoOn, sInfo] = await Promise.all([
        api.loadAppData(),
        api.getShortcutStatus(),
        api.getAutostartEnabled(),
        api.getStorageInfo(),
      ]);
      setData(loaded);
      setShortcutStatus(scStatus);
      setAutostart(autoOn);
      setStorageInfo(sInfo);

      if (!scStatus.quickAddOk && scStatus.quickAddError) {
        showToast("全局唤起热键被占用，请在设置中自定义改键", { tone: "amber", duration: 3600 });
      }

      unlistenBounds = await api.onWindowBoundsChanged(() => {
        if (geomTimerRef.current) window.clearTimeout(geomTimerRef.current);
        geomTimerRef.current = window.setTimeout(() => {
          api.saveWindowGeometry().catch(() => {});
        }, 350);
      });

      unlistenQuickAdd = await api.listenQuickAdd(() => {
        setData((prev) =>
          prev
            ? {
                ...prev,
                panel: { ...prev.panel, isLocked: false, isPassthrough: false },
              }
            : prev
        );
        setSettingsOpen(false);
        setOpenPopover(null);
        wakePanel();
        window.setTimeout(() => {
          quickInputRef.current?.focus();
          quickInputRef.current?.select();
        }, 40);
      });

      unlistenUnlocked = await api.listenUnlocked(() => {
        setData((prev) =>
          prev
            ? {
                ...prev,
                panel: { ...prev.panel, isLocked: false, isPassthrough: false },
              }
            : prev
        );
        wakePanel();
      });

      unlistenAutostart = await api.listenAutostartChanged((enabled) => {
        setAutostart(enabled);
        setData((prev) =>
          prev ? { ...prev, panel: { ...prev.panel, autoStart: enabled } } : prev
        );
      });

      setSyncStatus(await api.getSyncStatus());
      unlistenSyncStatus = await api.listenSyncStatus((status) => {
        setSyncStatus(status);
        if (status.lastSyncAt !== null) {
          setData((prev) =>
            prev ? { ...prev, webdav: { ...prev.webdav, lastSyncAt: status.lastSyncAt } } : prev
          );
        }
      });
      unlistenDataSynced = await api.listenDataSynced((remote) => {
        setData((prev) => {
          if (!prev) return prev;
          const groups = mergeById(prev.groups, remote.groups);
          const activeOk =
            prev.activeGroupId === "all" ||
            groups.some((g) => g.id === prev.activeGroupId && g.deleted_at === null);
          return {
            ...prev,
            groups,
            tasks: mergeById(prev.tasks, remote.tasks),
            activeGroupId: activeOk ? prev.activeGroupId : "all",
            webdav: { ...prev.webdav, lastSyncAt: remote.webdav.lastSyncAt },
          };
        });
      });
    })();

    return () => {
      unlistenBounds?.();
      unlistenQuickAdd?.();
      unlistenUnlocked?.();
      unlistenAutostart?.();
      unlistenSyncStatus?.();
      unlistenDataSynced?.();
      pendingTimersRef.current.forEach((id) => window.clearTimeout(id));
      if (silentTimerRef.current) window.clearTimeout(silentTimerRef.current);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (geomTimerRef.current) window.clearTimeout(geomTimerRef.current);
    };
  }, [showToast, wakePanel]);

  // Apply light/dark theme class on <html>
  useEffect(() => {
    if (!data) return;
    document.documentElement.classList.toggle("dark", data.theme === "dark");
  }, [data?.theme]);

  // Global outside click to close popovers & Esc handler
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest(".fluent-popover") && !target.closest("[data-popover-trigger]")) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (openPopover) {
          setOpenPopover(null);
        } else if (closeModalOpen) {
          setCloseModalOpen(false);
        } else if (importModalOpen) {
          setImportModalOpen(false);
        } else if (exportModal) {
          setExportModal(null);
        } else if (pendingDeleteGroupId) {
          setPendingDeleteGroupId(null);
        } else if (settingsOpen) {
          setSettingsOpen(false);
        } else if (expandedTaskId) {
          setExpandedTaskId(null);
        }
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [
    openPopover,
    closeModalOpen,
    importModalOpen,
    exportModal,
    pendingDeleteGroupId,
    settingsOpen,
    expandedTaskId,
  ]);

  // Derived active (non-deleted) groups & tasks
  const visibleGroups = useMemo(() => {
    if (!data) return [];
    return data.groups
      .filter((g) => g.deleted_at === null)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [data]);

  const visibleTasks = useMemo(() => {
    if (!data) return [];
    return data.tasks.filter((t) => t.deleted_at === null);
  }, [data]);

  const incompleteCounts = useMemo(() => {
    const map: Record<string, number> = { all: 0 };
    for (const t of visibleTasks) {
      if (!t.isCompleted) {
        map.all += 1;
        map[t.groupId] = (map[t.groupId] ?? 0) + 1;
      }
    }
    return map;
  }, [visibleTasks]);

  const filteredTasks = useMemo(() => {
    if (!data) return [];
    return visibleTasks
      .filter((t) => data.activeGroupId === "all" || t.groupId === data.activeGroupId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [data, visibleTasks]);

  const activeTasks = useMemo(() => filteredTasks.filter((t) => !t.isCompleted), [filteredTasks]);
  const completedTasks = useMemo(() => filteredTasks.filter((t) => t.isCompleted), [filteredTasks]);

  const defaultGroup = useMemo(
    () => visibleGroups.find((g) => g.isDefault) || visibleGroups[0],
    [visibleGroups]
  );

  const activeGroup = useMemo(() => {
    if (!data || data.activeGroupId === "all") return null;
    return visibleGroups.find((g) => g.id === data.activeGroupId) || defaultGroup || null;
  }, [data, visibleGroups, defaultGroup]);

  const effectiveQuickGroup = useMemo(() => {
    if (quickGroupOverride) {
      const found = visibleGroups.find((g) => g.id === quickGroupOverride);
      if (found) return found;
    }
    if (data && data.activeGroupId !== "all") {
      const found = visibleGroups.find((g) => g.id === data.activeGroupId);
      if (found) return found;
    }
    return defaultGroup;
  }, [quickGroupOverride, data, visibleGroups, defaultGroup]);

  // Actions
  const handleChangeLayer = async (layer: LayerMode) => {
    mutateData((prev) => ({ ...prev, panel: { ...prev.panel, layer } }));
    await api.setWindowLayer(layer);
    const msgs: Record<LayerMode, string> = {
      desktop: "已切换为「嵌入桌面层」：贴合壁纸上方，Win+D 不最小化",
      normal: "已切换为「普通窗口」：支持 Alt+Tab 常规切换",
      topmost: "已切换为「始终置顶」：悬浮在所有软件上方",
    };
    showToast(msgs[layer]);
  };

  // Unified one-click Lock + Mouse Passthrough toggle
  const handleToggleLockPassthrough = async () => {
    if (!data) return;
    const nextLocked = !(data.panel.isLocked || data.panel.isPassthrough);
    if (nextLocked) {
      setExpandedTaskId(null);
      setSettingsOpen(false);
      setOpenPopover(null);
    }
    mutateData((prev) => ({
      ...prev,
      panel: { ...prev.panel, isLocked: nextLocked, isPassthrough: nextLocked },
    }));
    await api.setLockPassthrough(nextLocked);

    if (!nextLocked) {
      wakePanel();
    }
  };

  // Toggle compact desktop mini input window
  const handleToggleMiniMode = async () => {
    if (!data) return;
    const nextMini = !data.panel.isMini;
    if (nextMini) {
      setExpandedTaskId(null);
      setOpenPopover(null);
      setSettingsOpen(false);
      setCloseModalOpen(false);
    }
    setData((prev) => (prev ? { ...prev, panel: { ...prev.panel, isMini: nextMini } } : prev));
    await api.setMiniMode(nextMini);
    if (nextMini) {
      requestAnimationFrame(() => quickInputRef.current?.focus());
    }
  };

  // Handle close button according to saved closeAction ("ask" | "tray" | "quit")
  const handleRequestClose = async () => {
    if (!data) return;
    const action = data.panel.closeAction || "ask";
    if (action === "tray") {
      await api.hideToTray();
      return;
    }
    if (action === "quit") {
      await api.quitApp();
      return;
    }
    // Expand first if currently in 88px mini mode so the close confirmation modal fits cleanly
    if (data.panel.isMini) {
      setData((prev) => (prev ? { ...prev, panel: { ...prev.panel, isMini: false } } : prev));
      await api.setMiniMode(false);
    }
    setCloseModalOpen(true);
  };

  const handleConfirmClose = async (choice: "tray" | "quit", remember: boolean) => {
    setCloseModalOpen(false);
    if (remember && data) {
      const nextData: AppData = {
        ...data,
        panel: { ...data.panel, closeAction: choice },
      };
      setData(nextData);
      // Save synchronously before exiting or hiding so preference is never lost
      await api.saveAppData(nextData);
    }
    if (choice === "tray") {
      await api.hideToTray();
    } else {
      await api.quitApp();
    }
  };

  const handleSaveGroup = (editingId: string | null, name: string, color: string) => {
    const ts = Date.now();
    if (editingId) {
      mutateData((prev) => ({
        ...prev,
        groups: prev.groups.map((g) =>
          g.id === editingId ? { ...g, name, color, updated_at: ts } : g
        ),
      }));
      showToast(`已更新分组「${name}」`);
    } else {
      const newId = `grp_${ts}`;
      mutateData((prev) => ({
        ...prev,
        activeGroupId: newId,
        groups: [
          ...prev.groups,
          {
            id: newId,
            name,
            color,
            isDefault: false,
            sortOrder: prev.groups.length,
            updated_at: ts,
            deleted_at: null,
          },
        ],
      }));
      setQuickGroupOverride(null);
      showToast(`已创建分组「${name}」`);
    }
  };

  const handleReorderGroups = useCallback(
    (sourceId: string, targetId: string) => {
      if (sourceId === targetId) return;
      const ts = Date.now();
      mutateData((prev) => {
        const active = prev.groups
          .filter((g) => g.deleted_at === null)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const srcIdx = active.findIndex((g) => g.id === sourceId);
        const tgtIdx = active.findIndex((g) => g.id === targetId);
        if (srcIdx === -1 || tgtIdx === -1 || srcIdx === tgtIdx) return prev;

        const reordered = [...active];
        const [moved] = reordered.splice(srcIdx, 1);
        reordered.splice(tgtIdx, 0, moved);

        const orderMap = new Map<string, number>();
        reordered.forEach((g, idx) => orderMap.set(g.id, idx));

        return {
          ...prev,
          groups: prev.groups.map((g) => {
            const nextOrder = orderMap.get(g.id);
            if (nextOrder === undefined || nextOrder === g.sortOrder) return g;
            return { ...g, sortOrder: nextOrder, updated_at: ts };
          }),
        };
      });
    },
    [mutateData]
  );

  const executeDeleteGroup = (groupId: string, mode: "move" | "delete") => {
    if (!data || !defaultGroup) return;
    const grp = visibleGroups.find((g) => g.id === groupId);
    if (!grp || grp.isDefault) return;
    const ts = Date.now();

    mutateData((prev) => ({
      ...prev,
      activeGroupId: prev.activeGroupId === groupId ? "all" : prev.activeGroupId,
      groups: prev.groups.map((g) =>
        g.id === groupId ? { ...g, updated_at: ts, deleted_at: ts } : g
      ),
      tasks: prev.tasks.map((t) => {
        if (t.deleted_at !== null || t.groupId !== groupId) return t;
        if (mode === "move") {
          return { ...t, groupId: defaultGroup.id, updated_at: ts };
        }
        return { ...t, updated_at: ts, deleted_at: ts };
      }),
    }));

    if (quickGroupOverride === groupId) setQuickGroupOverride(null);
    setPendingDeleteGroupId(null);
    showToast(
      mode === "move"
        ? `已删除「${grp.name}」，任务已移至默认分组`
        : `已删除分组「${grp.name}」及组内任务`
    );
  };

  const handleRequestDeleteGroup = (groupId: string) => {
    const grp = visibleGroups.find((g) => g.id === groupId);
    if (!grp || grp.isDefault) return;
    const tasksInGroup = visibleTasks.filter((t) => t.groupId === groupId);
    if (tasksInGroup.length === 0) {
      executeDeleteGroup(groupId, "move");
    } else {
      setPendingDeleteGroupId(groupId);
    }
  };

  // 1.2s Anti-misclick completion buffer
  const cancelPendingComplete = useCallback((taskId: string) => {
    const timer = pendingTimersRef.current.get(taskId);
    if (timer) {
      window.clearTimeout(timer);
      pendingTimersRef.current.delete(taskId);
    }
    setPendingCompleteIds((prev) => {
      if (!prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
  }, []);

  const handleCheckboxClick = (taskId: string) => {
    if (pendingCompleteIds.has(taskId)) {
      cancelPendingComplete(taskId);
      return;
    }
    if (expandedTaskId === taskId) setExpandedTaskId(null);

    setPendingCompleteIds((prev) => new Set(prev).add(taskId));
    const timer = window.setTimeout(() => {
      pendingTimersRef.current.delete(taskId);
      setPendingCompleteIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
      const ts = Date.now();
      mutateData((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === taskId ? { ...t, isCompleted: true, isPinned: false, updated_at: ts } : t
        ),
      }));
    }, 1200);
    pendingTimersRef.current.set(taskId, timer);
  };

  const handleCreateTask = (title: string, dueDate: string) => {
    if (!effectiveQuickGroup) return;
    const ts = Date.now();
    mutateData((prev) => {
      const minOrder = prev.tasks.reduce((min, t) => Math.min(min, t.sortOrder), 0);
      const newTask: Task = {
        id: `t_${ts}_${Math.random().toString(36).slice(2, 5)}`,
        groupId: effectiveQuickGroup.id,
        title,
        note: "",
        isCompleted: false,
        isPinned: false,
        dueDate,
        sortOrder: minOrder - 1,
        createdAt: ts,
        updated_at: ts,
        deleted_at: null,
      };
      return { ...prev, tasks: [newTask, ...prev.tasks] };
    });
  };

  const handleUpdateTask = (taskId: string, patch: Partial<Task>) => {
    const ts = Date.now();
    mutateData((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, ...patch, updated_at: ts } : t)),
    }));
  };

  const handleDeleteTask = (taskId: string) => {
    cancelPendingComplete(taskId);
    if (expandedTaskId === taskId) setExpandedTaskId(null);
    const ts = Date.now();
    mutateData((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, updated_at: ts, deleted_at: ts } : t
      ),
    }));
    showToast("已删除任务", {
      actionLabel: "撤销",
      onAction: () => {
        const restoreTs = Date.now();
        mutateData((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId ? { ...t, updated_at: restoreTs, deleted_at: null } : t
          ),
        }));
      },
    });
  };

  const handleClearCompleted = () => {
    if (!data) return;
    const toClear = completedTasks.map((t) => t.id);
    if (toClear.length === 0) return;
    const clearSet = new Set(toClear);
    const ts = Date.now();

    mutateData((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        clearSet.has(t.id) ? { ...t, updated_at: ts, deleted_at: ts } : t
      ),
    }));

    showToast(`已清理 ${toClear.length} 条已完成任务`, {
      actionLabel: "撤销",
      onAction: () => {
        const restoreTs = Date.now();
        mutateData((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            clearSet.has(t.id) ? { ...t, updated_at: restoreTs, deleted_at: null } : t
          ),
        }));
      },
    });
  };

  const handleReorderTasks = (sourceId: string, targetId: string, insertBefore: boolean) => {
    const ts = Date.now();
    mutateData((prev) => {
      const src = prev.tasks.find((t) => t.id === sourceId);
      const tgt = prev.tasks.find((t) => t.id === targetId);
      if (!src || !tgt) return prev;

      const updatedSrc: Task = { ...src, isPinned: tgt.isPinned, updated_at: ts };
      const ordered = [...prev.tasks].sort((a, b) => a.sortOrder - b.sortOrder);
      const rest = ordered.filter((t) => t.id !== sourceId);
      let idx = rest.findIndex((t) => t.id === targetId);
      if (!insertBefore) idx += 1;
      rest.splice(idx, 0, updatedSrc);

      const reindexed = rest.map((t, i) =>
        t.sortOrder === i ? t : { ...t, sortOrder: i, updated_at: ts }
      );
      return { ...prev, tasks: reindexed };
    });
  };

  const handleDropTaskToGroup = (taskId: string, targetGroupId: string) => {
    const task = visibleTasks.find((t) => t.id === taskId);
    const grp = visibleGroups.find((g) => g.id === targetGroupId);
    if (!task || !grp || task.groupId === targetGroupId) return;
    handleUpdateTask(taskId, { groupId: targetGroupId });
    showToast(`已移至「${grp.name}」分组`);
  };

  const handleConfirmChangeDataDir = async (
    dir: string,
    strategy: "overwrite" | "use_existing"
  ) => {
    try {
      const res = await api.changeDataDir(dir, strategy);
      setData(res.data);
      setStorageInfo(res.storage);
      showToast(
        strategy === "use_existing"
          ? "已切换目录并加载已有数据"
          : "已迁移并切换数据保存位置",
        { tone: "blue" }
      );
    } catch (err) {
      showToast(`切换失败：${String(err)}`, { tone: "amber", duration: 3200 });
    }
  };

  const handleResetDataDir = async () => {
    try {
      const res = await api.resetDataDirToDefault();
      setData(res.data);
      setStorageInfo(res.storage);
      showToast("已恢复默认数据保存位置", { tone: "blue" });
    } catch (err) {
      showToast(`恢复失败：${String(err)}`, { tone: "amber", duration: 3200 });
    }
  };

  const handleImportData = (
    payload: { groups: Group[]; tasks: Task[] },
    mode: "merge" | "replace"
  ) => {
    const ts = Date.now();
    mutateData((prev) => {
      let nextGroups: Group[];
      let nextTasks: Task[];

      if (mode === "replace") {
        // Replace = tombstone everything not in the backup and stamp imported items as newest,
        // so cloud sync converges to exactly the imported content on every device.
        const importedGroupIds = new Set(payload.groups.map((g) => g.id));
        const importedTaskIds = new Set(payload.tasks.map((t) => t.id));
        nextGroups = [
          ...prev.groups
            .filter((g) => !importedGroupIds.has(g.id))
            .map((g) => ({ ...g, isDefault: false, updated_at: ts, deleted_at: g.deleted_at ?? ts })),
          ...payload.groups.map((g) => ({ ...g, updated_at: ts })),
        ];
        if (!nextGroups.some((g) => g.isDefault && g.deleted_at === null)) {
          nextGroups = nextGroups.filter((g) => g.id !== "default");
          nextGroups.unshift({
            id: "default",
            name: "默认",
            color: "#64748B",
            isDefault: true,
            sortOrder: 0,
            updated_at: ts,
            deleted_at: null,
          });
        }
        const validGroupIds = new Set(nextGroups.filter((g) => g.deleted_at === null).map((g) => g.id));
        const defId = nextGroups.find((g) => g.isDefault && g.deleted_at === null)?.id ?? nextGroups[0].id;
        nextTasks = [
          ...prev.tasks
            .filter((t) => !importedTaskIds.has(t.id))
            .map((t) => ({ ...t, updated_at: ts, deleted_at: t.deleted_at ?? ts })),
          ...payload.tasks.map((t) => ({
            ...t,
            updated_at: ts,
            groupId: validGroupIds.has(t.groupId) ? t.groupId : defId,
          })),
        ];
      } else {
        // Smart merge by id (newer updated_at wins; missing items appended)
        const groupMap = new Map<string, Group>();
        prev.groups.forEach((g) => groupMap.set(g.id, g));
        payload.groups.forEach((g) => {
          const existing = groupMap.get(g.id);
          if (!existing) {
            groupMap.set(g.id, { ...g, isDefault: false, sortOrder: groupMap.size });
          } else if (g.updated_at > existing.updated_at) {
            groupMap.set(g.id, { ...g, isDefault: existing.isDefault });
          }
        });
        nextGroups = Array.from(groupMap.values());

        const validGroupIds = new Set(nextGroups.filter((g) => g.deleted_at === null).map((g) => g.id));
        const defId = nextGroups.find((g) => g.isDefault && g.deleted_at === null)?.id ?? nextGroups[0].id;

        const taskMap = new Map<string, Task>();
        prev.tasks.forEach((t) => taskMap.set(t.id, t));
        payload.tasks.forEach((t) => {
          const safeTask = validGroupIds.has(t.groupId) ? t : { ...t, groupId: defId };
          const existing = taskMap.get(safeTask.id);
          if (!existing || safeTask.updated_at > existing.updated_at) {
            taskMap.set(safeTask.id, safeTask);
          }
        });
        nextTasks = Array.from(taskMap.values());
      }

      return {
        ...prev,
        activeGroupId: "all",
        groups: nextGroups,
        tasks: nextTasks,
      };
    });

    setImportModalOpen(false);
    const activeCount = payload.tasks.filter((t) => t.deleted_at === null).length;
    showToast(
      mode === "merge"
        ? `已智能合并导入 ${activeCount} 条任务`
        : `已覆盖恢复 ${activeCount} 条任务`,
      { tone: "blue" }
    );
  };

  const handleOpenExport = (format: "json" | "markdown") => {
    if (!data) return;
    setSettingsOpen(false);
    if (format === "json") {
      const content = JSON.stringify(
        {
          app: "Dod",
          exportedAt: new Date().toISOString(),
          groups: visibleGroups,
          tasks: visibleTasks,
        },
        null,
        2
      );
      setExportModal({ format, content });
    } else {
      const lines = [`# Dod 待办清单`, `> 导出时间：${new Date().toLocaleString("zh-CN")}`, ""];
      visibleGroups.forEach((grp) => {
        const grpTasks = visibleTasks
          .filter((t) => t.groupId === grp.id)
          .sort((a, b) => Number(a.isCompleted) - Number(b.isCompleted) || a.sortOrder - b.sortOrder);
        lines.push(`## ${grp.name} (${grpTasks.filter((t) => !t.isCompleted).length} 待办)`);
        if (grpTasks.length === 0) {
          lines.push("- （暂无任务）");
        } else {
          grpTasks.forEach((t) => {
            const box = t.isCompleted ? "[x]" : "[ ]";
            const pin = t.isPinned ? " 📌" : "";
            const due = t.dueDate ? ` \`${t.dueDate}\`` : "";
            lines.push(`- ${box} ${t.title}${pin}${due}`);
            if (t.note.trim()) {
              lines.push(`  - 备注：${t.note.trim().replace(/\n/g, " ")}`);
            }
          });
        }
        lines.push("");
      });
      setExportModal({ format, content: lines.join("\n") });
    }
  };

  if (!data || !defaultGroup || !effectiveQuickGroup) {
    return null;
  }

  const isLockedMode = data.panel.isLocked || data.panel.isPassthrough;
  const effectiveSilent = (isSilent && data.panel.autoSilent) || isLockedMode;
  const computedOpacity =
    previewOpacity !== null
      ? previewOpacity / 100
      : effectiveSilent
        ? data.panel.silentOpacity / 100
        : 1;

  const canResize = !isLockedMode;
  const pendingDeleteGroup = pendingDeleteGroupId
    ? visibleGroups.find((g) => g.id === pendingDeleteGroupId) ?? null
    : null;
  const pendingCompleteArray = Array.from(pendingCompleteIds);
  const latestPendingId = pendingCompleteArray[pendingCompleteArray.length - 1];

  const handleEdgeResize = (dir: ResizeDirection) => (e: React.PointerEvent) => {
    if (!canResize || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    api.startWindowResize(dir);
  };

  return (
    <div className="w-full h-full p-[3px] relative">
      <aside
        ref={panelRef}
        id="memo-panel"
        onMouseEnter={wakePanel}
        onPointerDown={wakePanel}
        onMouseLeave={() => scheduleSilentMode(false)}
        style={{ opacity: computedOpacity }}
        className={`fluent-acrylic w-full h-full rounded-[14px] flex flex-col relative overflow-hidden ${
          effectiveSilent ? "is-silent" : ""
        } ${isLockedMode ? "is-passthrough" : ""}`}
      >
        {/* Top subtle glow accent line */}
        <div
          className="absolute top-0 left-5 right-5 h-[2px] rounded-b-full bg-gradient-to-r from-transparent via-blue-500/55 to-transparent transition-opacity duration-200 pointer-events-none z-10"
          style={{ opacity: effectiveSilent ? 0 : 1 }}
        />

        {/* 1. Top Control Bar (36px) */}
        <HeaderBar
          activeGroupId={data.activeGroupId}
          activeGroup={activeGroup}
          totalIncomplete={incompleteCounts["all"] ?? 0}
          panel={data.panel}
          unlockShortcut={data.shortcuts.unlock}
          openPopover={openPopover}
          setOpenPopover={setOpenPopover}
          onStartDrag={() => api.startWindowDrag()}
          onChangeLayer={handleChangeLayer}
          onToggleViewMode={() =>
            mutateData((prev) => ({
              ...prev,
              panel: {
                ...prev.panel,
                viewMode: (prev.panel.viewMode ?? "list") === "grid" ? "list" : "grid",
              },
            }))
          }
          onToggleLockPassthrough={handleToggleLockPassthrough}
          onToggleMiniMode={handleToggleMiniMode}
          onReportLockRect={handleReportLockRect}
          onOpenSettings={() => setSettingsOpen(true)}
          onRequestClose={handleRequestClose}
        />

        {/* 2. Horizontal Group Capsule Bar (hidden in desktop mini mode) */}
        {!data.panel.isMini && (
          <GroupBar
            groups={visibleGroups}
            activeGroupId={data.activeGroupId}
            incompleteCounts={incompleteCounts}
            draggedTaskId={draggedTaskId}
            hoveredDropGroupId={hoveredDropGroupId}
            openPopover={openPopover}
            setOpenPopover={setOpenPopover}
            onSelectGroup={(id) => {
              setQuickGroupOverride(null);
              setExpandedTaskId(null);
              mutateData((prev) => ({ ...prev, activeGroupId: id }));
            }}
            onSaveGroup={handleSaveGroup}
            onReorderGroups={handleReorderGroups}
            onRequestDeleteGroup={handleRequestDeleteGroup}
          />
        )}

        {/* 3. Task List Main Area (hidden in desktop mini mode) */}
        {!data.panel.isMini && (
          <TaskList
            activeGroupId={data.activeGroupId}
            viewMode={data.panel.viewMode ?? "list"}
            groups={visibleGroups}
            activeTasks={activeTasks}
            completedTasks={completedTasks}
            completedExpanded={data.completedExpanded}
            expandedTaskId={expandedTaskId}
            pendingCompleteIds={pendingCompleteIds}
            draggedTaskId={draggedTaskId}
            quickAddShortcut={data.shortcuts.quickAdd}
            setDraggedTaskId={setDraggedTaskId}
            setHoveredDropGroupId={setHoveredDropGroupId}
            setExpandedTaskId={setExpandedTaskId}
            onCheckboxClick={handleCheckboxClick}
            onCancelPendingComplete={cancelPendingComplete}
            onTogglePin={(id) => {
              const t = visibleTasks.find((item) => item.id === id);
              if (t) handleUpdateTask(id, { isPinned: !t.isPinned });
            }}
            onDeleteTask={handleDeleteTask}
            onUpdateTask={handleUpdateTask}
            onReorderTasks={handleReorderTasks}
            onDropTaskToGroup={handleDropTaskToGroup}
            onToggleCompletedDrawer={() =>
              mutateData((prev) => ({ ...prev, completedExpanded: !prev.completedExpanded }))
            }
            onClearCompleted={handleClearCompleted}
            onRestoreTask={(id) => handleUpdateTask(id, { isCompleted: false })}
          />
        )}

        {/* 4. Bottom Persistent Quick-Add Bar (44px, ALWAYS visible even in mini mode!) */}
        <QuickAddBar
          inputRef={quickInputRef}
          groups={visibleGroups}
          effectiveGroup={effectiveQuickGroup}
          quickAddShortcut={data.shortcuts.quickAdd}
          compact={data.panel.isMini}
          openPopover={openPopover}
          setOpenPopover={setOpenPopover}
          onSelectQuickGroup={(id) => setQuickGroupOverride(id)}
          onCreateTask={handleCreateTask}
          onFocusInput={wakePanel}
          onEscapeBlur={() => scheduleSilentMode(true)}
        />

        {/* Bottom 1.2s Anti-Misclick Undo Bar */}
        {latestPendingId && (
          <div className="absolute bottom-[50px] left-2.5 right-2.5 z-[85] pointer-events-auto">
            <div className="toast-enter fluent-popover rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 relative overflow-hidden">
              <span className="text-[11.5px] text-[var(--text-primary)] truncate">
                已完成任务，1.2 秒后归档
              </span>
              <button
                type="button"
                onClick={() => cancelPendingComplete(latestPendingId)}
                className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-600 hover:bg-blue-700 text-white transition shrink-0"
              >
                撤销
              </button>
              <div
                key={latestPendingId}
                className="countdown-bar absolute bottom-0 left-0 right-0 h-[2px] bg-blue-500"
              />
            </div>
          </div>
        )}

        {/* Floating Toasts */}
        {toasts.length > 0 && (
          <div className="absolute bottom-[50px] left-2.5 right-2.5 z-[90] pointer-events-none flex flex-col items-center gap-1.5">
            {toasts.map((t) => {
              const toneClass =
                t.tone === "amber"
                  ? "bg-amber-500/95 text-white border border-amber-300/60 shadow-xl"
                  : t.tone === "blue"
                    ? "bg-blue-600/95 text-white border border-blue-400/50 shadow-xl"
                    : "fluent-popover text-[var(--text-primary)]";
              return (
                <div
                  key={t.id}
                  className={`toast-enter pointer-events-auto px-3 py-1.5 rounded-full text-[11.5px] font-medium flex items-center gap-2 max-w-full ${toneClass}`}
                >
                  <span className="truncate">{t.message}</span>
                  {t.actionLabel && t.onAction && (
                    <button
                      type="button"
                      onClick={() => {
                        t.onAction?.();
                        setToasts((prev) => prev.filter((item) => item.id !== t.id));
                      }}
                      className="px-2 py-0.5 rounded-full bg-blue-500/20 hover:bg-blue-500/30 text-[10.5px] font-semibold shrink-0 transition"
                    >
                      {t.actionLabel}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Visible Bottom-Right Resize Grip (only in full mode) */}
        {canResize && !data.panel.isMini && (
          <div
            title="拖拽调整面板大小"
            onPointerDown={handleEdgeResize("SouthEast")}
            className="resize-grip absolute bottom-0.5 right-0.5 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-1 opacity-45 hover:opacity-90 transition-opacity z-30"
          >
            <svg className="w-2.5 h-2.5 text-[var(--text-muted)]" viewBox="0 0 10 10" fill="none">
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </div>
        )}

        {/* Settings Modal */}
        {settingsOpen && (
          <SettingsModal
            data={data}
            shortcutStatus={shortcutStatus}
            autostart={autostart}
            storageInfo={storageInfo}
            onClose={() => {
              setPreviewOpacity(null);
              setSettingsOpen(false);
            }}
            onChangeTheme={(theme: ThemeMode) => mutateData((prev) => ({ ...prev, theme }))}
            onChangeCloseAction={(closeAction: CloseAction) =>
              mutateData((prev) => ({
                ...prev,
                panel: { ...prev.panel, closeAction },
              }))
            }
            onChangeOpacity={(opacity, previewing) => {
              setPreviewOpacity(previewing ? opacity : null);
              mutateData((prev) => ({
                ...prev,
                panel: { ...prev.panel, silentOpacity: opacity },
              }));
            }}
            onToggleAutoSilent={() =>
              mutateData((prev) => {
                const nextAuto = !prev.panel.autoSilent;
                if (!nextAuto) setIsSilent(false);
                return { ...prev, panel: { ...prev.panel, autoSilent: nextAuto } };
              })
            }
            onToggleAutostart={async () => {
              try {
                const next = await api.setAutostartEnabled(!autostart);
                setAutostart(next);
                setData((prev) =>
                  prev ? { ...prev, panel: { ...prev.panel, autoStart: next } } : prev
                );
                showToast(next ? "已开启开机自动启动" : "已关闭开机自动启动");
              } catch (err) {
                showToast(`设置自启失败：${String(err)}`, { tone: "amber" });
              }
            }}
            onUpdateShortcuts={async (quickAdd, unlock) => {
              const status = await api.updateShortcuts(quickAdd, unlock);
              setShortcutStatus(status);
              mutateData((prev) => ({ ...prev, shortcuts: { quickAdd, unlock } }));
              if (status.quickAddOk && status.unlockOk) {
                showToast("全局快捷键已更新", { tone: "blue" });
              } else {
                showToast("部分快捷键被占用，请查看设置提示", { tone: "amber" });
              }
            }}
            onUpdateWebDav={async (webdav: WebDavConfig) => {
              const saved = await api.saveWebDavConfig(webdav);
              setData((prev) => (prev ? { ...prev, webdav: saved } : prev));
              return saved;
            }}
            syncStatus={syncStatus}
            onTestWebDav={(cfg: WebDavConfig) => api.testWebDav(cfg)}
            onSyncNow={async () => {
              try {
                await api.syncNow();
                showToast("同步完成", { tone: "blue" });
              } catch (err) {
                showToast(`同步失败：${String(err)}`, { tone: "amber", duration: 3600 });
              }
            }}
            onPickDataFolder={() => api.pickDataFolder()}
            onConfirmChangeDataDir={handleConfirmChangeDataDir}
            onResetDataDir={handleResetDataDir}
            onOpenDataFolder={() => api.openDataFolder()}
            onOpenExport={handleOpenExport}
            onOpenImport={() => {
              setSettingsOpen(false);
              setImportModalOpen(true);
            }}
          />
        )}

        {/* Import JSON Backup Modal */}
        {importModalOpen && (
          <ImportModal
            onImport={handleImportData}
            onClose={() => setImportModalOpen(false)}
          />
        )}

        {/* Close Behavior Confirmation Modal */}
        {closeModalOpen && (
          <CloseConfirmModal
            onSelectTray={(remember) => handleConfirmClose("tray", remember)}
            onSelectQuit={(remember) => handleConfirmClose("quit", remember)}
            onCancel={() => setCloseModalOpen(false)}
          />
        )}

        {/* Non-Empty Group Deletion Confirmation Modal */}
        {pendingDeleteGroup && (
          <DeleteGroupModal
            group={pendingDeleteGroup}
            taskCount={visibleTasks.filter((t) => t.groupId === pendingDeleteGroup.id).length}
            onMoveToDefault={() => executeDeleteGroup(pendingDeleteGroup.id, "move")}
            onDeleteWithTasks={() => executeDeleteGroup(pendingDeleteGroup.id, "delete")}
            onCancel={() => setPendingDeleteGroupId(null)}
          />
        )}

        {/* Export JSON / Markdown Modal */}
        {exportModal && (
          <ExportModal
            format={exportModal.format}
            content={exportModal.content}
            onClose={() => setExportModal(null)}
            onCopied={() => showToast("已复制到剪贴板", { tone: "blue" })}
            onDownloaded={(ext) => showToast(`已导出 .${ext} 文件`)}
          />
        )}
      </aside>

      {/* Frameless Window Edge Resize Handles (horizontal-only in mini mode) */}
      {canResize && (
        <>
          <div onPointerDown={handleEdgeResize("West")} className="fixed left-0 top-3 bottom-3 w-[5px] cursor-ew-resize z-40" />
          <div onPointerDown={handleEdgeResize("East")} className="fixed right-0 top-3 bottom-3 w-[5px] cursor-ew-resize z-40" />
          {!data.panel.isMini && (
            <>
              <div onPointerDown={handleEdgeResize("North")} className="fixed top-0 left-3 right-3 h-[5px] cursor-ns-resize z-40" />
              <div onPointerDown={handleEdgeResize("South")} className="fixed bottom-0 left-3 right-3 h-[5px] cursor-ns-resize z-40" />
              <div onPointerDown={handleEdgeResize("NorthWest")} className="fixed top-0 left-0 w-3 h-3 cursor-nwse-resize z-50" />
              <div onPointerDown={handleEdgeResize("NorthEast")} className="fixed top-0 right-0 w-3 h-3 cursor-nesw-resize z-50" />
              <div onPointerDown={handleEdgeResize("SouthWest")} className="fixed bottom-0 left-0 w-3 h-3 cursor-nesw-resize z-50" />
              <div onPointerDown={handleEdgeResize("SouthEast")} className="fixed bottom-0 right-0 w-3 h-3 cursor-nwse-resize z-50" />
            </>
          )}
        </>
      )}
    </div>
  );
}
