import React, { useState } from "react";
import type {
  AppData,
  CloseAction,
  PickFolderResult,
  ShortcutStatus,
  StorageInfo,
  SyncStatus,
  ThemeMode,
  WebDavConfig,
} from "../types";
import { JIANGUOYUN_DAV_URL } from "../types";
import { CloseIcon } from "./Icons";

function formatSyncTime(ts: number | null): string {
  if (!ts) return "尚未同步";
  const d = new Date(ts);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (d.toDateString() === now.toDateString()) return `今天 ${hh}:${mm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

interface SettingsModalProps {
  data: AppData;
  shortcutStatus: ShortcutStatus;
  autostart: boolean;
  storageInfo: StorageInfo;
  onClose: () => void;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeCloseAction: (action: CloseAction) => void;
  onChangeOpacity: (opacity: number, previewing: boolean) => void;
  onToggleAutoSilent: () => void;
  onToggleAutostart: () => void;
  onUpdateShortcuts: (quickAdd: string, unlock: string) => Promise<void>;
  onUpdateWebDav: (webdav: WebDavConfig) => Promise<WebDavConfig>;
  syncStatus: SyncStatus;
  onTestWebDav: (webdav: WebDavConfig) => Promise<string>;
  onSyncNow: () => Promise<void>;
  onPickDataFolder: () => Promise<PickFolderResult | null>;
  onConfirmChangeDataDir: (dir: string, strategy: "overwrite" | "use_existing") => Promise<void>;
  onResetDataDir: () => Promise<void>;
  onOpenDataFolder: () => Promise<void>;
  onOpenExport: (format: "json" | "markdown") => void;
  onOpenImport: () => void;
}

function formatKeyCombo(e: React.KeyboardEvent): string | null {
  const key = e.key;
  if (["Control", "Alt", "Shift", "Meta"].includes(key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (parts.length === 0) return null;
  const normalized = key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key;
  parts.push(normalized);
  return parts.join("+");
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  data,
  shortcutStatus,
  autostart,
  storageInfo,
  onClose,
  onChangeTheme,
  onChangeCloseAction,
  onChangeOpacity,
  onToggleAutoSilent,
  onToggleAutostart,
  onUpdateShortcuts,
  onUpdateWebDav,
  syncStatus,
  onTestWebDav,
  onSyncNow,
  onPickDataFolder,
  onConfirmChangeDataDir,
  onResetDataDir,
  onOpenDataFolder,
  onOpenExport,
  onOpenImport,
}) => {
  const [tab, setTab] = useState<"general" | "sync">("general");
  const [quickAddDraft, setQuickAddDraft] = useState(data.shortcuts.quickAdd);
  const [unlockDraft, setUnlockDraft] = useState(data.shortcuts.unlock);
  const [recordingField, setRecordingField] = useState<"quickAdd" | "unlock" | null>(null);
  const [savingShortcuts, setSavingShortcuts] = useState(false);

  const [webdavDraft, setWebdavDraft] = useState<WebDavConfig>({
    ...data.webdav,
    url: data.webdav.url || JIANGUOYUN_DAV_URL,
  });
  const [webdavBusy, setWebdavBusy] = useState<"test" | "save" | "sync" | null>(null);
  const [webdavNotice, setWebdavNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pendingFolder, setPendingFolder] = useState<PickFolderResult | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);

  const webdavDirty =
    webdavDraft.enabled !== data.webdav.enabled ||
    webdavDraft.url !== (data.webdav.url || JIANGUOYUN_DAV_URL) ||
    webdavDraft.username !== data.webdav.username ||
    webdavDraft.password !== data.webdav.password;
  const hasCredentials = webdavDraft.username.trim() !== "" && webdavDraft.password !== "";

  const handleTestWebDav = async () => {
    setWebdavBusy("test");
    setWebdavNotice(null);
    try {
      const msg = await onTestWebDav(webdavDraft);
      setWebdavNotice({ ok: true, text: msg });
    } catch (err) {
      setWebdavNotice({ ok: false, text: String(err) });
    } finally {
      setWebdavBusy(null);
    }
  };

  const handleSaveWebDav = async (override?: Partial<WebDavConfig>) => {
    const next = { ...webdavDraft, ...override };
    setWebdavDraft(next);
    setWebdavBusy("save");
    setWebdavNotice(null);
    try {
      await onUpdateWebDav(next);
      setWebdavNotice({
        ok: true,
        text: next.enabled ? "已保存，正在自动同步…" : "已保存，自动同步已关闭",
      });
    } catch (err) {
      setWebdavNotice({ ok: false, text: String(err) });
    } finally {
      setWebdavBusy(null);
    }
  };

  const handleSyncNow = async () => {
    setWebdavBusy("sync");
    setWebdavNotice(null);
    try {
      await onSyncNow();
    } finally {
      setWebdavBusy(null);
    }
  };

  const syncBadge = (() => {
    if (!data.webdav.enabled) return { text: "未开启", cls: "bg-slate-500/15 text-[var(--text-secondary)]" };
    switch (syncStatus.state) {
      case "syncing":
        return { text: "同步中", cls: "bg-blue-500/15 text-blue-600 dark:text-blue-400" };
      case "error":
        return { text: "同步失败", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400" };
      case "ok":
        return { text: "已同步", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" };
      default:
        return { text: "等待同步", cls: "bg-slate-500/15 text-[var(--text-secondary)]" };
    }
  })();

  const handleSaveShortcuts = async () => {
    setSavingShortcuts(true);
    try {
      await onUpdateShortcuts(quickAddDraft, unlockDraft);
    } finally {
      setSavingShortcuts(false);
    }
  };

  const handlePickFolderClick = async () => {
    setStorageBusy(true);
    try {
      const res = await onPickDataFolder();
      if (!res) return;
      if (res.path.toLowerCase() === storageInfo.currentDir.toLowerCase()) return;
      if (res.hasExistingData) {
        setPendingFolder(res);
      } else {
        await onConfirmChangeDataDir(res.path, "overwrite");
      }
    } finally {
      setStorageBusy(false);
    }
  };

  const handleResolveConflict = async (strategy: "overwrite" | "use_existing") => {
    if (!pendingFolder) return;
    setStorageBusy(true);
    try {
      await onConfirmChangeDataDir(pendingFolder.path, strategy);
      setPendingFolder(null);
    } finally {
      setStorageBusy(false);
    }
  };

  const handleResetClick = async () => {
    setStorageBusy(true);
    try {
      await onResetDataDir();
      setPendingFolder(null);
    } finally {
      setStorageBusy(false);
    }
  };

  const storageModeBadge = storageInfo.isCustom
    ? "自定义目录"
    : storageInfo.isPortableDefault
      ? "程序同目录"
      : "系统默认";

  return (
    <div
      className="fixed inset-0 z-[96] bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-2.5"
      onClick={onClose}
    >
      <div
        className="fluent-popover w-full max-w-[300px] max-h-[92%] rounded-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-3.5 py-2.5 border-b border-[var(--acrylic-divider)] flex items-center justify-between shrink-0">
          <span className="text-[13px] font-medium">Dod 设置</span>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
          >
            <CloseIcon />
          </button>
        </div>

        {/* Mini Tab Switcher */}
        <div className="px-3 pt-2 flex gap-1 shrink-0">
          {[
            { id: "general" as const, label: "常规与热键" },
            { id: "sync" as const, label: "数据与同步" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex-1 py-1 rounded-lg text-[11.5px] font-medium transition ${
                tab === t.id
                  ? "bg-[var(--surface-active)] text-blue-600 dark:text-blue-400"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto task-scroll p-3 space-y-3 text-[11.5px]">
          {tab === "general" ? (
            <>
              {/* Theme Switch */}
              <div className="flex items-center justify-between">
                <span className="font-medium">外观主题</span>
                <div className="flex bg-[var(--surface-hover)] p-0.5 rounded-lg">
                  {(
                    [
                      { id: "light" as ThemeMode, label: "浅色" },
                      { id: "dark" as ThemeMode, label: "深色" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeTheme(opt.id)}
                      className={`px-2.5 py-0.5 rounded-md text-[11px] transition ${
                        data.theme === opt.id
                          ? "bg-blue-600 text-white font-medium shadow-sm"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Close Button Action */}
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium shrink-0">关闭行为</span>
                <div className="flex bg-[var(--surface-hover)] p-0.5 rounded-lg">
                  {(
                    [
                      { id: "ask" as CloseAction, label: "询问" },
                      { id: "tray" as CloseAction, label: "托盘" },
                      { id: "quit" as CloseAction, label: "退出" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeCloseAction(opt.id)}
                      className={`px-2 py-0.5 rounded-md text-[11px] transition ${
                        (data.panel.closeAction || "ask") === opt.id
                          ? "bg-blue-600 text-white font-medium shadow-sm"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Silent Opacity Slider */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">静默态不透明度</span>
                  <span className="font-medium tabular-nums">{data.panel.silentOpacity}%</span>
                </div>
                <input
                  type="range"
                  min={55}
                  max={100}
                  value={data.panel.silentOpacity}
                  style={{
                    background: `linear-gradient(to right, #3b82f6 0%, #3b82f6 ${
                      ((data.panel.silentOpacity - 55) / 45) * 100
                    }%, var(--acrylic-divider) ${
                      ((data.panel.silentOpacity - 55) / 45) * 100
                    }%, var(--acrylic-divider) 100%)`,
                  }}
                  onChange={(e) => onChangeOpacity(Number(e.target.value), true)}
                  onMouseUp={(e) =>
                    onChangeOpacity(Number((e.target as HTMLInputElement).value), false)
                  }
                  onTouchEnd={(e) =>
                    onChangeOpacity(Number((e.target as HTMLInputElement).value), false)
                  }
                  className="fluent-range w-full cursor-pointer"
                />
              </div>

              {/* Auto-silent toggle */}
              <button
                type="button"
                onClick={onToggleAutoSilent}
                className="w-full flex items-center justify-between text-left"
              >
                <div>
                  <div className="font-medium">失焦自动静默降噪</div>
                  <div className="text-[10.5px] text-[var(--text-secondary)]">
                    移出 2 秒后淡出图标并降低透明度
                  </div>
                </div>
                <div
                  className={`w-8 h-[18px] rounded-full relative transition-colors shrink-0 ml-2 ${
                    data.panel.autoSilent ? "bg-blue-500" : "bg-slate-300 dark:bg-slate-600"
                  }`}
                >
                  <span
                    className="w-3.5 h-3.5 rounded-full bg-white shadow absolute top-[2px] left-[2px] transition-transform"
                    style={{
                      transform: data.panel.autoSilent ? "translateX(14px)" : "translateX(0)",
                    }}
                  />
                </div>
              </button>

              {/* Autostart toggle */}
              <button
                type="button"
                onClick={onToggleAutostart}
                className="w-full flex items-center justify-between text-left"
              >
                <div>
                  <div className="font-medium">开机自动启动</div>
                  <div className="text-[10.5px] text-[var(--text-secondary)]">
                    默认开启，登录 Windows 后自动常驻桌面
                  </div>
                </div>
                <div
                  className={`w-8 h-[18px] rounded-full relative transition-colors shrink-0 ml-2 ${
                    autostart ? "bg-blue-500" : "bg-slate-300 dark:bg-slate-600"
                  }`}
                >
                  <span
                    className="w-3.5 h-3.5 rounded-full bg-white shadow absolute top-[2px] left-[2px] transition-transform"
                    style={{
                      transform: autostart ? "translateX(14px)" : "translateX(0)",
                    }}
                  />
                </div>
              </button>

              <div className="h-px bg-[var(--acrylic-divider)]" />

              {/* Global Shortcuts Configuration */}
              <div className="space-y-2">
                <div className="font-medium">全局快捷键（点击输入框按键修改）</div>

                {/* Quick Add */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">唤起快录</span>
                    <input
                      type="text"
                      readOnly
                      value={recordingField === "quickAdd" ? "请按下组合键…" : quickAddDraft}
                      onFocus={() => setRecordingField("quickAdd")}
                      onBlur={() => setRecordingField(null)}
                      onKeyDown={(e) => {
                        e.preventDefault();
                        const combo = formatKeyCombo(e);
                        if (combo) {
                          setQuickAddDraft(combo);
                          setRecordingField(null);
                        }
                      }}
                      className="w-28 px-2 py-1 rounded-lg text-center font-mono text-[11px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none cursor-pointer"
                    />
                  </div>
                  {!shortcutStatus.quickAddOk && shortcutStatus.quickAddError && (
                    <p className="text-[10px] text-amber-500 leading-snug">
                      ⚠ {shortcutStatus.quickAddError}
                    </p>
                  )}
                </div>

                {/* Unlock */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">解除锁定/穿透</span>
                    <input
                      type="text"
                      readOnly
                      value={recordingField === "unlock" ? "请按下组合键…" : unlockDraft}
                      onFocus={() => setRecordingField("unlock")}
                      onBlur={() => setRecordingField(null)}
                      onKeyDown={(e) => {
                        e.preventDefault();
                        const combo = formatKeyCombo(e);
                        if (combo) {
                          setUnlockDraft(combo);
                          setRecordingField(null);
                        }
                      }}
                      className="w-28 px-2 py-1 rounded-lg text-center font-mono text-[11px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none cursor-pointer"
                    />
                  </div>
                  {!shortcutStatus.unlockOk && shortcutStatus.unlockError && (
                    <p className="text-[10px] text-amber-500 leading-snug">
                      ⚠ {shortcutStatus.unlockError}
                    </p>
                  )}
                </div>

                {(quickAddDraft !== data.shortcuts.quickAdd ||
                  unlockDraft !== data.shortcuts.unlock) && (
                  <button
                    type="button"
                    disabled={savingShortcuts}
                    onClick={handleSaveShortcuts}
                    className="w-full py-1.5 rounded-lg text-[11.5px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition disabled:opacity-50"
                  >
                    {savingShortcuts ? "应用中…" : "应用新快捷键"}
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Custom Data Storage Directory Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium">数据保存位置</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 font-medium">
                    {storageModeBadge}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-[var(--input-bg)] border border-[var(--acrylic-divider)] text-[10px] text-[var(--text-secondary)] break-all selectable font-mono leading-relaxed">
                  {storageInfo.dataFilePath}
                </div>

                {/* Inline conflict prompt when target folder already contains data.json */}
                {pendingFolder && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                    <div className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      目标目录已存在历史数据（data.json）
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)] break-all font-mono">
                      {pendingFolder.path}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={storageBusy}
                        onClick={() => handleResolveConflict("use_existing")}
                        className="py-1 px-2 rounded-lg text-[11px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition"
                      >
                        加载已有数据
                      </button>
                      <button
                        type="button"
                        disabled={storageBusy}
                        onClick={() => handleResolveConflict("overwrite")}
                        className="py-1 px-2 rounded-lg text-[11px] font-medium bg-amber-500/20 hover:bg-amber-500/30 text-amber-700 dark:text-amber-300 transition"
                      >
                        用当前覆盖
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingFolder(null)}
                      className="w-full py-0.5 text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      取消切换
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={storageBusy}
                    onClick={handlePickFolderClick}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition disabled:opacity-50"
                  >
                    更改位置
                  </button>
                  <button
                    type="button"
                    onClick={onOpenDataFolder}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--surface-hover)] hover:bg-blue-500/15 hover:text-blue-600 dark:hover:text-blue-400 transition"
                  >
                    打开目录
                  </button>
                  <button
                    type="button"
                    disabled={!storageInfo.isCustom || storageBusy}
                    onClick={handleResetClick}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--surface-hover)] hover:bg-blue-500/15 hover:text-blue-600 dark:hover:text-blue-400 transition disabled:opacity-40"
                  >
                    恢复默认
                  </button>
                </div>
                <p className="text-[10px] text-[var(--text-muted)] leading-snug">
                  默认保存在程序同级 data 目录（只读系统目录时自动回退至 AppData），可随时切换至网盘同步目录。
                </p>
              </div>

              <div className="h-px bg-[var(--acrylic-divider)]" />

              {/* Import & Export Actions */}
              <div className="space-y-1.5">
                <div className="font-medium">跨设备导入与导出</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={onOpenImport}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition"
                  >
                    导入 JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenExport("json")}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--surface-hover)] hover:bg-blue-500/15 hover:text-blue-600 dark:hover:text-blue-400 transition"
                  >
                    导出 JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenExport("markdown")}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--surface-hover)] hover:bg-blue-500/15 hover:text-blue-600 dark:hover:text-blue-400 transition"
                  >
                    导出 MD
                  </button>
                </div>
              </div>

              <div className="h-px bg-[var(--acrylic-divider)]" />

              {/* 坚果云 / WebDAV Sync */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium">坚果云同步</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${syncBadge.cls}`}>
                        {syncBadge.text}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      上次同步：{formatSyncTime(syncStatus.lastSyncAt ?? data.webdav.lastSyncAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={webdavBusy !== null}
                    onClick={() => {
                      const nextEnabled = !webdavDraft.enabled;
                      if (nextEnabled && !hasCredentials) {
                        setWebdavDraft((prev) => ({ ...prev, enabled: true }));
                        setWebdavNotice({ ok: false, text: "请先填写账号和应用密码，再点击「保存并同步」" });
                        return;
                      }
                      handleSaveWebDav({ enabled: nextEnabled });
                    }}
                    className={`w-8 h-[18px] rounded-full relative transition-colors shrink-0 ml-2 ${
                      webdavDraft.enabled ? "bg-blue-500" : "bg-slate-300 dark:bg-slate-600"
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full bg-white shadow absolute top-[2px] left-[2px] transition-transform"
                      style={{
                        transform: webdavDraft.enabled ? "translateX(14px)" : "translateX(0)",
                      }}
                    />
                  </button>
                </div>

                {data.webdav.enabled && syncStatus.state === "error" && syncStatus.message && (
                  <p className="text-[10px] text-amber-500 leading-snug break-all">⚠ {syncStatus.message}</p>
                )}

                <input
                  type="url"
                  value={webdavDraft.url}
                  onChange={(e) => setWebdavDraft({ ...webdavDraft, url: e.target.value })}
                  placeholder={JIANGUOYUN_DAV_URL}
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={webdavDraft.username}
                  onChange={(e) => setWebdavDraft({ ...webdavDraft, username: e.target.value })}
                  placeholder="坚果云账号（登录邮箱）"
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="password"
                  value={webdavDraft.password}
                  onChange={(e) => setWebdavDraft({ ...webdavDraft, password: e.target.value })}
                  placeholder="第三方应用密码（非登录密码）"
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none"
                />

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={webdavBusy !== null || !hasCredentials}
                    onClick={handleTestWebDav}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--surface-hover)] hover:bg-blue-500/15 hover:text-blue-600 dark:hover:text-blue-400 transition disabled:opacity-40"
                  >
                    {webdavBusy === "test" ? "测试中…" : "测试连接"}
                  </button>
                  {webdavDirty || !data.webdav.enabled ? (
                    <button
                      type="button"
                      disabled={webdavBusy !== null || !hasCredentials}
                      onClick={() => handleSaveWebDav({ enabled: true })}
                      className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition disabled:opacity-40"
                    >
                      {webdavBusy === "save" ? "保存中…" : "保存并同步"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={webdavBusy !== null || syncStatus.state === "syncing"}
                      onClick={handleSyncNow}
                      className="px-2 py-1.5 rounded-lg text-[11px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition disabled:opacity-40"
                    >
                      {webdavBusy === "sync" || syncStatus.state === "syncing" ? "同步中…" : "立即同步"}
                    </button>
                  )}
                </div>

                {webdavNotice && (
                  <p
                    className={`text-[10px] leading-snug break-all ${
                      webdavNotice.ok ? "text-emerald-600 dark:text-emerald-400" : "text-amber-500"
                    }`}
                  >
                    {webdavNotice.ok ? "✓ " : "⚠ "}
                    {webdavNotice.text}
                  </p>
                )}

                <p className="text-[10px] text-[var(--text-muted)] leading-snug">
                  应用密码获取：坚果云网页 → 账户信息 → 安全选项 → 第三方应用管理 → 添加应用。数据保存在坚果云「Dod/data.json」，修改后几秒自动上传，每 5 分钟自动拉取；窗口位置、主题等本机设置不会同步。
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
