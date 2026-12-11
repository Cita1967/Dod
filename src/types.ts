export type LayerMode = "desktop" | "normal" | "topmost";
export type ThemeMode = "dark" | "light";
export type CloseAction = "ask" | "tray" | "quit";
export type ViewMode = "list" | "grid";

export interface Group {
  id: string;
  name: string;
  color: string;
  isDefault: boolean;
  sortOrder: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface Task {
  id: string;
  groupId: string;
  title: string;
  note: string;
  isCompleted: boolean;
  isPinned: boolean;
  dueDate: string;
  sortOrder: number;
  createdAt: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface PanelConfig {
  x: number | null;
  y: number | null;
  width: number;
  height: number;
  layer: LayerMode;
  isLocked: boolean;
  isPassthrough: boolean;
  autoSilent: boolean;
  silentOpacity: number;
  closeAction: CloseAction;
  isMini: boolean;
  expandedHeight: number | null;
  viewMode?: ViewMode;
  autoStart?: boolean;
}

export interface ShortcutConfig {
  quickAdd: string;
  unlock: string;
}

export interface WebDavConfig {
  enabled: boolean;
  url: string;
  username: string;
  password: string;
  lastSyncAt: number | null;
}

export type SyncState = "disabled" | "idle" | "syncing" | "ok" | "error";

export interface SyncStatus {
  state: SyncState;
  message: string;
  lastSyncAt: number | null;
}

export const JIANGUOYUN_DAV_URL = "https://dav.jianguoyun.com/dav/";

export interface AppData {
  version: number;
  groups: Group[];
  tasks: Task[];
  activeGroupId: string;
  completedExpanded: boolean;
  panel: PanelConfig;
  theme: ThemeMode;
  shortcuts: ShortcutConfig;
  webdav: WebDavConfig;
}

export interface ShortcutStatus {
  quickAdd: string;
  quickAddOk: boolean;
  quickAddError: string | null;
  unlock: string;
  unlockOk: boolean;
  unlockError: string | null;
}

export interface StorageInfo {
  currentDir: string;
  dataFilePath: string;
  defaultDir: string;
  isCustom: boolean;
  isPortableDefault: boolean;
}

export interface PickFolderResult {
  path: string;
  hasExistingData: boolean;
}

export interface SwitchStorageResult {
  data: AppData;
  storage: StorageInfo;
}

export interface ToastItem {
  id: string;
  message: string;
  tone?: "default" | "amber" | "blue";
  actionLabel?: string;
  onAction?: () => void;
}

export const SWATCH_COLORS = [
  "#3B82F6",
  "#8B5CF6",
  "#F59E0B",
  "#10B981",
  "#EC4899",
  "#64748B",
];

export function getRelativeDateISO(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDueBadge(dueDate: string): { text: string; urgent: boolean } | null {
  if (!dueDate) return null;
  const todayISO = getRelativeDateISO(0);
  const yesterdayISO = getRelativeDateISO(-1);
  const tomorrowISO = getRelativeDateISO(1);

  if (dueDate < todayISO) {
    const label = dueDate === yesterdayISO ? "已逾期 · 昨天" : `已逾期 · ${dueDate.slice(5)}`;
    return { text: label, urgent: true };
  }
  if (dueDate === todayISO) {
    return { text: "今天截止", urgent: true };
  }
  if (dueDate === tomorrowISO) {
    return { text: "明天", urgent: false };
  }
  const parts = dueDate.split("-");
  if (parts.length === 3) {
    return { text: `${Number(parts[1])}月${Number(parts[2])}日`, urgent: false };
  }
  return { text: dueDate, urgent: false };
}
