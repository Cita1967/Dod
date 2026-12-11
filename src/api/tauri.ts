import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  AppData,
  LayerMode,
  PickFolderResult,
  ShortcutStatus,
  StorageInfo,
  SwitchStorageResult,
  SyncStatus,
  WebDavConfig,
} from "../types";

export type ResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

const FALLBACK_KEY = "dod_browser_fallback_v1";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function loadAppData(): Promise<AppData> {
  if (!isTauriRuntime()) {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (raw) return JSON.parse(raw) as AppData;
    const ts = Date.now();
    return {
      version: 1,
      groups: [
        { id: "default", name: "默认", color: "#64748B", isDefault: true, sortOrder: 0, updated_at: ts, deleted_at: null },
        { id: "priority", name: "今日优先", color: "#3B82F6", isDefault: false, sortOrder: 1, updated_at: ts, deleted_at: null },
      ],
      tasks: [],
      activeGroupId: "all",
      completedExpanded: false,
      panel: {
        x: null,
        y: null,
        width: 320,
        height: 440,
        layer: "desktop",
        isLocked: false,
        isPassthrough: false,
        autoSilent: true,
        silentOpacity: 78,
        closeAction: "ask",
        isMini: false,
        expandedHeight: null,
        viewMode: "list",
        autoStart: true,
      },
      theme: "dark",
      shortcuts: { quickAdd: "Alt+N", unlock: "Alt+Shift+L" },
      webdav: { enabled: false, url: "", username: "", password: "", lastSyncAt: null },
    };
  }
  return invoke<AppData>("load_app_data");
}

export async function saveAppData(data: AppData): Promise<void> {
  if (!isTauriRuntime()) {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(data));
    return;
  }
  await invoke("save_app_data", { data });
}

export async function saveWindowGeometry(): Promise<[number, number, number, number] | null> {
  if (!isTauriRuntime()) return null;
  return invoke<[number, number, number, number]>("save_window_geometry");
}

export async function setWindowLayer(layer: LayerMode): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_window_layer", { layer });
}

export async function setLockPassthrough(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_lock_passthrough", { enabled });
}

export async function setLockButtonRect(
  x: number,
  y: number,
  width: number,
  height: number
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_lock_button_rect", { x, y, width, height });
}

export async function hideToTray(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_to_tray");
}

export async function quitApp(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("quit_app");
}

export async function setMiniMode(mini: boolean): Promise<[number, number, number, number] | null> {
  if (!isTauriRuntime()) return null;
  return invoke<[number, number, number, number]>("set_mini_mode", { mini });
}

export async function getShortcutStatus(): Promise<ShortcutStatus> {
  if (!isTauriRuntime()) {
    return {
      quickAdd: "Alt+N",
      quickAddOk: true,
      quickAddError: null,
      unlock: "Alt+Shift+L",
      unlockOk: true,
      unlockError: null,
    };
  }
  return invoke<ShortcutStatus>("get_shortcut_status");
}

export async function updateShortcuts(quickAdd: string, unlock: string): Promise<ShortcutStatus> {
  if (!isTauriRuntime()) {
    return {
      quickAdd,
      quickAddOk: true,
      quickAddError: null,
      unlock,
      unlockOk: true,
      unlockError: null,
    };
  }
  return invoke<ShortcutStatus>("update_shortcuts", { quickAdd, unlock });
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("get_autostart_enabled");
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return enabled;
  return invoke<boolean>("set_autostart_enabled", { enabled });
}

export async function getStorageInfo(): Promise<StorageInfo> {
  if (!isTauriRuntime()) {
    return {
      currentDir: ".\\data",
      dataFilePath: ".\\data\\data.json",
      defaultDir: ".\\data",
      isCustom: false,
      isPortableDefault: true,
    };
  }
  return invoke<StorageInfo>("get_storage_info_cmd");
}

export async function pickDataFolder(): Promise<PickFolderResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<PickFolderResult | null>("pick_data_folder");
}

export async function changeDataDir(
  newDir: string,
  strategy: "overwrite" | "use_existing"
): Promise<SwitchStorageResult> {
  return invoke<SwitchStorageResult>("change_data_dir", { newDir, strategy });
}

export async function resetDataDirToDefault(): Promise<SwitchStorageResult> {
  return invoke<SwitchStorageResult>("reset_data_dir_to_default");
}

export async function openDataFolder(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_data_folder");
}

export async function startWindowDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().startDragging();
}

export async function startWindowResize(direction: ResizeDirection): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().startResizeDragging(direction);
}

export async function onWindowBoundsChanged(cb: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  const win = getCurrentWindow();
  const un1 = await win.onMoved(() => cb());
  const un2 = await win.onResized(() => cb());
  return () => {
    un1();
    un2();
  };
}

export async function listenQuickAdd(cb: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen("dod://quick-add", () => cb());
}

export async function listenUnlocked(cb: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen("dod://unlocked", () => cb());
}

export async function listenAutostartChanged(cb: (enabled: boolean) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<boolean>("dod://autostart-changed", (e) => cb(e.payload));
}

export async function getSyncStatus(): Promise<SyncStatus> {
  if (!isTauriRuntime()) return { state: "disabled", message: "", lastSyncAt: null };
  return invoke<SyncStatus>("get_sync_status");
}

export async function saveWebDavConfig(config: WebDavConfig): Promise<WebDavConfig> {
  if (!isTauriRuntime()) return config;
  return invoke<WebDavConfig>("webdav_save_config", { config });
}

export async function testWebDav(config: WebDavConfig): Promise<string> {
  if (!isTauriRuntime()) return "浏览器预览模式不支持 WebDAV";
  return invoke<string>("webdav_test", { config });
}

export async function syncNow(): Promise<SyncStatus> {
  if (!isTauriRuntime()) return { state: "disabled", message: "", lastSyncAt: null };
  return invoke<SyncStatus>("webdav_sync_now");
}

export async function listenSyncStatus(cb: (status: SyncStatus) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<SyncStatus>("dod://sync-status", (e) => cb(e.payload));
}

export async function listenDataSynced(cb: (data: AppData) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<AppData>("dod://data-synced", (e) => cb(e.payload));
}
