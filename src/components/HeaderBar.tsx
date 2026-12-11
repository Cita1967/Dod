import React, { useEffect, useRef } from "react";
import type { Group, LayerMode, PanelConfig } from "../types";
import {
  BrandCheckIcon,
  CloseIcon,
  LayerIcon,
  LockIcon,
  MiniCollapseIcon,
  MiniExpandIcon,
  SettingsIcon,
  ViewGridIcon,
  ViewListIcon,
} from "./Icons";

interface HeaderBarProps {
  activeGroupId: string;
  activeGroup: Group | null;
  totalIncomplete: number;
  panel: PanelConfig;
  unlockShortcut: string;
  openPopover: string | null;
  setOpenPopover: (id: string | null) => void;
  onStartDrag: () => void;
  onChangeLayer: (layer: LayerMode) => void;
  onToggleViewMode: () => void;
  onToggleLockPassthrough: () => void;
  onToggleMiniMode: () => void;
  onReportLockRect: (rect: { x: number; y: number; width: number; height: number }) => void;
  onOpenSettings: () => void;
  onRequestClose: () => void;
}

const LAYER_LABELS: Record<LayerMode, string> = {
  desktop: "嵌入桌面层",
  normal: "普通窗口",
  topmost: "始终置顶",
};

export const HeaderBar: React.FC<HeaderBarProps> = ({
  activeGroupId,
  activeGroup,
  totalIncomplete,
  panel,
  unlockShortcut,
  openPopover,
  setOpenPopover,
  onStartDrag,
  onChangeLayer,
  onToggleViewMode,
  onToggleLockPassthrough,
  onToggleMiniMode,
  onReportLockRect,
  onOpenSettings,
  onRequestClose,
}) => {
  const lockBtnRef = useRef<HTMLButtonElement>(null);
  const isLockedMode = panel.isLocked || panel.isPassthrough;
  const isMini = panel.isMini;

  useEffect(() => {
    const report = () => {
      const el = lockBtnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        onReportLockRect({ x: r.left, y: r.top, width: r.width, height: r.height });
      }
    };
    report();
    const ro = new ResizeObserver(report);
    if (lockBtnRef.current) ro.observe(lockBtnRef.current);
    window.addEventListener("resize", report);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [isLockedMode, isMini, onReportLockRect]);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if (isLockedMode) return;
    const target = e.target as HTMLElement;
    if (target.closest("button") || target.closest(".fluent-popover")) return;
    onStartDrag();
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (isLockedMode) return;
    const target = e.target as HTMLElement;
    if (target.closest("button") || target.closest(".fluent-popover")) return;
    onToggleMiniMode();
  };

  const viewLabel = activeGroupId === "all" ? "全部" : activeGroup?.name ?? "默认";

  return (
    <header
      id="memo-header"
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
      className={`h-[36px] px-2.5 flex items-center justify-between shrink-0 border-b border-[var(--acrylic-divider)] select-none relative ${
        isLockedMode ? "cursor-default" : "cursor-move"
      }`}
    >
      {/* Left: Brand 'Dod' + Current View/Group Name (or Mini Task Counter) + Lock Badge */}
      <div className="flex items-center gap-1.5 min-w-0 pr-1">
        <BrandCheckIcon />
        <span className="text-[13px] font-medium tracking-tight text-[var(--text-primary)] shrink-0">
          Dod
        </span>
        {isMini ? (
          <button
            type="button"
            title="点击展开完整任务列表"
            onClick={(e) => {
              e.stopPropagation();
              if (!isLockedMode) onToggleMiniMode();
            }}
            className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-blue-500/12 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 font-medium transition shrink-0 cursor-pointer"
          >
            {totalIncomplete > 0 ? `${totalIncomplete} 条待办` : "全部完成"}
          </button>
        ) : (
          <>
            <span className="text-[var(--text-muted)] text-[11px] opacity-60 shrink-0">/</span>
            <div className="flex items-center gap-1 min-w-0">
              {activeGroupId !== "all" && activeGroup && (
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ background: activeGroup.color }}
                />
              )}
              <span className="text-[11.5px] font-medium text-[var(--text-secondary)] truncate">
                {viewLabel}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Right: View/Layer/Settings/Mini/Close fade in silent mode; Lock icon stays quietly visible & clickable when locked */}
      <div className="flex items-center gap-0.5 shrink-0">
        {/* List / Grid Board View Toggle */}
        {!isMini && (
          <button
            type="button"
            title={
              (panel.viewMode ?? "list") === "grid"
                ? "切换为列表行视图"
                : "切换为块状任务板视图"
            }
            onClick={(e) => {
              e.stopPropagation();
              if (isLockedMode) return;
              setOpenPopover(null);
              onToggleViewMode();
            }}
            className={`silent-fade w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--surface-hover)] transition cursor-pointer ${
              (panel.viewMode ?? "list") === "grid"
                ? "text-blue-500"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {(panel.viewMode ?? "list") === "grid" ? <ViewListIcon /> : <ViewGridIcon />}
          </button>
        )}

        {/* Layer Mode Toggle (hidden in mini mode to keep bar ultra-clean) */}
        {!isMini && (
          <button
            type="button"
            data-popover-trigger
            title={`窗口层级：${LAYER_LABELS[panel.layer]}（点击切换）`}
            onClick={(e) => {
              e.stopPropagation();
              if (isLockedMode) return;
              setOpenPopover(openPopover === "layer" ? null : "layer");
            }}
            className="silent-fade w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
          >
            <LayerIcon layer={panel.layer} />
          </button>
        )}

        {/* One-Click Lock + Passthrough Toggle (quiet neutral closed-lock icon when locked, zero color distraction) */}
        <button
          ref={lockBtnRef}
          type="button"
          title={
            isLockedMode
              ? `点击解锁 Dod（或按 ${unlockShortcut}）`
              : `一键锁定并开启鼠标穿透（解锁热键 ${unlockShortcut}）`
          }
          onClick={(e) => {
            e.stopPropagation();
            setOpenPopover(null);
            onToggleLockPassthrough();
          }}
          className={`w-6 h-6 rounded-md flex items-center justify-center transition cursor-pointer ${
            isLockedMode
              ? "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] opacity-100 pointer-events-auto"
              : "silent-fade text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <LockIcon locked={isLockedMode} />
        </button>

        {/* Settings Entry */}
        {!isMini && (
          <button
            type="button"
            data-popover-trigger
            title="设置与数据目录"
            onClick={(e) => {
              e.stopPropagation();
              if (isLockedMode) return;
              setOpenPopover(null);
              onOpenSettings();
            }}
            className="silent-fade w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
          >
            <SettingsIcon />
          </button>
        )}

        {/* Mini Desktop Window Toggle */}
        <button
          type="button"
          title={isMini ? "展开完整备忘录窗口" : "收起为桌面迷你输入窗"}
          onClick={(e) => {
            e.stopPropagation();
            if (isLockedMode) return;
            setOpenPopover(null);
            onToggleMiniMode();
          }}
          className={`silent-fade w-6 h-6 rounded-md flex items-center justify-center transition cursor-pointer ${
            isMini
              ? "text-blue-500 hover:bg-blue-500/15"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          {isMini ? <MiniExpandIcon /> : <MiniCollapseIcon />}
        </button>

        {/* Close Button (Ask / Hide to Tray / Quit) */}
        <button
          type="button"
          title="关闭"
          onClick={(e) => {
            e.stopPropagation();
            if (isLockedMode) return;
            setOpenPopover(null);
            onRequestClose();
          }}
          className="silent-fade w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 transition cursor-pointer"
        >
          <CloseIcon />
        </button>
      </div>

      {/* POPOVER: Layer Mode Selection */}
      {openPopover === "layer" && !isLockedMode && !isMini && (
        <div className="fluent-popover absolute top-[35px] right-2 w-[232px] rounded-xl p-1.5 z-50 cursor-default">
          <div className="px-2.5 py-1 text-[10.5px] font-medium text-[var(--text-muted)]">
            窗口展示层级
          </div>
          {(
            [
              {
                id: "desktop" as LayerMode,
                title: "嵌入桌面层",
                desc: "贴合壁纸上方，按 Win+D 不最小化",
              },
              {
                id: "normal" as LayerMode,
                title: "普通窗口",
                desc: "常规层级，支持 Alt+Tab 切换",
              },
              {
                id: "topmost" as LayerMode,
                title: "始终置顶",
                desc: "悬浮在所有软件最上方，便于对照",
              },
            ] as const
          ).map((item) => {
            const active = panel.layer === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChangeLayer(item.id);
                  setOpenPopover(null);
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--surface-hover)] flex items-start gap-2 transition ${
                  active ? "bg-[var(--surface-active)]" : ""
                }`}
              >
                <span className="mt-0.5 shrink-0">
                  <LayerIcon layer={item.id} className="w-4 h-4" />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium">{item.title}</span>
                    {active && <span className="text-blue-500 text-[12px]">✓</span>}
                  </div>
                  <p className="text-[10.5px] text-[var(--text-secondary)] leading-snug mt-0.5">
                    {item.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
};
