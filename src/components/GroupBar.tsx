import React, { useEffect, useRef, useState } from "react";
import { SWATCH_COLORS, type Group } from "../types";
import { PlusIcon, TrashIcon } from "./Icons";

interface GroupBarProps {
  groups: Group[];
  activeGroupId: string;
  incompleteCounts: Record<string, number>;
  draggedTaskId: string | null;
  hoveredDropGroupId: string | null;
  openPopover: string | null;
  setOpenPopover: (id: string | null) => void;
  onSelectGroup: (groupId: string) => void;
  onSaveGroup: (editingId: string | null, name: string, color: string) => void;
  onReorderGroups: (sourceId: string, targetId: string) => void;
  onRequestDeleteGroup: (groupId: string) => void;
}

export const GroupBar: React.FC<GroupBarProps> = ({
  groups,
  activeGroupId,
  incompleteCounts,
  draggedTaskId,
  hoveredDropGroupId,
  openPopover,
  setOpenPopover,
  onSelectGroup,
  onSaveGroup,
  onReorderGroups,
  onRequestDeleteGroup,
}) => {
  const navRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);

  const [isExpanded, setIsExpanded] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupColor, setGroupColor] = useState(SWATCH_COLORS[0]);

  // Pointer-based smooth category drag-to-reorder state
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);
  const dragSessionRef = useRef<{
    groupId: string;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<{
    groupId: string;
    x: number;
    y: number;
  } | null>(null);

  const isPopoverPinned = openPopover === "group-editor" || openPopover === "group-context";

  useEffect(() => {
    if (openPopover !== "group-context") {
      setContextMenu(null);
    }
  }, [openPopover]);

  useEffect(() => {
    if (openPopover === "group-editor") {
      setTimeout(() => nameInputRef.current?.focus(), 30);
    }
  }, [openPopover]);

  useEffect(() => {
    if (!isPopoverPinned && !draggingGroupId && !draggedTaskId) {
      if (navRef.current && !navRef.current.matches(":hover")) {
        setIsExpanded(false);
      }
    }
  }, [isPopoverPinned, draggingGroupId, draggedTaskId]);

  useEffect(() => {
    return () => {
      if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    };
  }, []);

  // Global pointer tracking for smooth category drag-to-reorder
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session) return;

      const dist = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);
      if (!session.active && dist >= 5) {
        session.active = true;
        suppressClickRef.current = true;
        setDraggingGroupId(session.groupId);
        setIsExpanded(true);
      }

      if (session.active) {
        setGhostPos({ x: e.clientX, y: e.clientY });
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const targetTab = el?.closest("[data-reorder-group-id]") as HTMLElement | null;
        const targetId = targetTab?.dataset.reorderGroupId;
        if (targetId && targetId !== session.groupId) {
          onReorderGroups(session.groupId, targetId);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session) return;
      const wasActive = session.active;
      dragSessionRef.current = null;
      setDraggingGroupId(null);
      setGhostPos(null);

      if (wasActive) {
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);

        // Collapse if pointer released outside the nav/expanded box
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (el && navRef.current && !navRef.current.contains(el) && !isPopoverPinned) {
          setIsExpanded(false);
        }
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [onReorderGroups, isPopoverPinned]);

  const handleNavEnter = () => {
    if (leaveTimerRef.current) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    setIsExpanded(true);
  };

  const handleNavLeave = () => {
    if (draggingGroupId || isPopoverPinned) return;
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = window.setTimeout(() => {
      setIsExpanded(false);
    }, 140);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) > 0 && scrollRef.current) {
      scrollRef.current.scrollLeft += e.deltaY;
    }
  };

  const openCreateEditor = () => {
    setEditingGroupId(null);
    setGroupName("");
    setGroupColor(SWATCH_COLORS[0]);
    setOpenPopover("group-editor");
  };

  const openEditEditor = (group: Group) => {
    setEditingGroupId(group.id);
    setGroupName(group.name);
    setGroupColor(group.color);
    setOpenPopover("group-editor");
  };

  const openGroupContext = (groupId: string, clientX: number, clientY: number) => {
    const clampedX = Math.max(8, Math.min(clientX, window.innerWidth - 148));
    const clampedY = Math.max(8, Math.min(clientY + 4, window.innerHeight - 108));
    setContextMenu({ groupId, x: clampedX, y: clampedY });
    setOpenPopover("group-context");
  };

  const handleSubmitGroup = () => {
    const trimmed = groupName.trim().slice(0, 12);
    if (!trimmed) {
      nameInputRef.current?.focus();
      return;
    }
    onSaveGroup(editingGroupId, trimmed, groupColor);
    setOpenPopover(null);
  };

  const renderAllTab = () => (
    <div
      onClick={() => {
        if (suppressClickRef.current) return;
        onSelectGroup("all");
      }}
      className={`group-tab relative flex items-center gap-1.5 px-2.5 h-[25px] rounded-full text-[11.5px] cursor-pointer shrink-0 transition-all duration-150 ${
        activeGroupId === "all"
          ? "bg-[var(--surface-active)] text-blue-600 dark:text-blue-400 font-semibold shadow-[inset_0_0_0_1px_rgba(59,130,246,0.28)]"
          : "text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
      }`}
    >
      <span>全部</span>
      {(incompleteCounts["all"] ?? 0) > 0 && (
        <span
          className={`text-[10px] tabular-nums ${
            activeGroupId === "all"
              ? "text-blue-600/80 dark:text-blue-300"
              : "text-[var(--text-muted)]"
          }`}
        >
          {incompleteCounts["all"]}
        </span>
      )}
    </div>
  );

  const renderGroupCapsule = (group: Group, inExpandedOverlay: boolean) => {
    const isActive = activeGroupId === group.id;
    const count = incompleteCounts[group.id] ?? 0;
    const isDropTarget = hoveredDropGroupId === group.id;
    const isBeingDragged = draggingGroupId === group.id;

    return (
      <div
        key={`${inExpandedOverlay ? "exp" : "bar"}_${group.id}`}
        data-reorder-group-id={inExpandedOverlay ? group.id : undefined}
        data-group-drop-id={group.id}
        onPointerDown={(e) => {
          if (e.button !== 0 || draggedTaskId) return;
          if ((e.target as HTMLElement).closest("button")) return;
          dragSessionRef.current = {
            groupId: group.id,
            startX: e.clientX,
            startY: e.clientY,
            active: false,
          };
        }}
        onClick={() => {
          if (suppressClickRef.current) return;
          onSelectGroup(group.id);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          openGroupContext(group.id, e.clientX, e.clientY);
        }}
        className={`group-tab group/tab relative flex items-center gap-1.5 px-2.5 h-[25px] rounded-full text-[11.5px] shrink-0 transition-all duration-150 select-none ${
          isBeingDragged
            ? "opacity-35 scale-95 ring-1 ring-dashed ring-blue-500/60 cursor-grabbing"
            : "cursor-grab active:cursor-grabbing"
        } ${isDropTarget ? "drag-target" : ""} ${
          isActive
            ? "bg-[var(--surface-active)] text-blue-600 dark:text-blue-400 font-semibold shadow-[inset_0_0_0_1px_rgba(59,130,246,0.28)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        }`}
      >
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: group.color }} />
        <span className="truncate max-w-[92px]">{group.name}</span>
        {count > 0 && (
          <span
            className={`text-[10px] tabular-nums ${
              isActive ? "text-blue-600/80 dark:text-blue-300" : "text-[var(--text-muted)]"
            }`}
          >
            {count}
          </span>
        )}
        <button
          type="button"
          data-popover-trigger
          title="编辑或删除分组"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            openGroupContext(group.id, rect.left, rect.bottom);
          }}
          className="hidden group-hover/tab:flex w-4 h-4 -mr-1 rounded-full items-center justify-center hover:bg-black/10 dark:hover:bg-white/15 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer shrink-0"
        >
          <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor">
            <circle cx="3.5" cy="8" r="1.2" />
            <circle cx="8" cy="8" r="1.2" />
            <circle cx="12.5" cy="8" r="1.2" />
          </svg>
        </button>
      </div>
    );
  };

  const ctxGroup = contextMenu ? groups.find((g) => g.id === contextMenu.groupId) : null;
  const draggingGroup = draggingGroupId ? groups.find((g) => g.id === draggingGroupId) : null;
  const showExpanded = isExpanded || Boolean(draggingGroupId) || Boolean(draggedTaskId);

  return (
    <nav
      ref={navRef}
      onMouseEnter={handleNavEnter}
      onMouseLeave={handleNavLeave}
      className="h-[36px] px-2 flex items-center gap-1 shrink-0 border-b border-[var(--acrylic-divider)] relative z-30"
    >
      {/* Collapsed Single-Line Bar (always occupies 36px so TaskList never jumps) */}
      <div
        ref={scrollRef}
        onWheel={handleWheel}
        className="flex-1 flex items-center gap-1 overflow-x-auto no-scrollbar py-1 pr-1"
      >
        {renderAllTab()}
        {groups.map((g) => renderGroupCapsule(g, false))}
      </div>

      {/* Sticky '+' Create Group Button */}
      <button
        type="button"
        data-popover-trigger
        title="新建分组"
        onClick={(e) => {
          e.stopPropagation();
          if (openPopover === "group-editor" && editingGroupId === null) {
            setOpenPopover(null);
          } else {
            openCreateEditor();
          }
        }}
        className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
      >
        <PlusIcon />
      </button>

      {/* Hover-Expanded Overlay Drawer: displays ALL categories wrapped & ready for drag-to-reorder */}
      {showExpanded && (
        <div className="fluent-popover absolute top-0 left-0 right-0 z-40 rounded-b-2xl border-x-0 border-t-0 px-2 pt-[5px] pb-2 shadow-xl">
          <div className="flex items-start gap-1">
            <div className="flex-1 flex flex-wrap items-center gap-1.5 max-h-[168px] overflow-y-auto task-scroll py-0.5 pr-1">
              {renderAllTab()}
              {groups.map((g) => renderGroupCapsule(g, true))}
            </div>
            <button
              type="button"
              data-popover-trigger
              title="新建分组"
              onClick={(e) => {
                e.stopPropagation();
                if (openPopover === "group-editor" && editingGroupId === null) {
                  setOpenPopover(null);
                } else {
                  openCreateEditor();
                }
              }}
              className="mt-0.5 w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
            >
              <PlusIcon />
            </button>
          </div>
          <div className="mt-1.5 pt-1 border-t border-[var(--acrylic-divider)] flex items-center justify-between px-1 text-[10px] text-[var(--text-muted)]">
            <span>{draggedTaskId ? "松开将任务移入对应分类" : "按住分类拖动可调整顺序 · 右键编辑"}</span>
            <span>共 {groups.length} 个分类</span>
          </div>
        </div>
      )}

      {/* Floating Drag Ghost Pill following pointer during category reorder */}
      {draggingGroup && ghostPos && (
        <div
          className="fixed z-[110] pointer-events-none flex items-center gap-1.5 px-2.5 h-[25px] rounded-full text-[11.5px] font-medium bg-[var(--popover-bg)] text-[var(--text-primary)] border border-blue-500/60 shadow-lg backdrop-blur-md"
          style={{
            left: `${ghostPos.x}px`,
            top: `${ghostPos.y}px`,
            transform: "translate(-50%, -50%) scale(1.04)",
          }}
        >
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ background: draggingGroup.color }}
          />
          <span>{draggingGroup.name}</span>
        </div>
      )}

      {/* POPOVER: Create / Edit Group */}
      {openPopover === "group-editor" && (
        <div className="fluent-popover absolute top-[35px] right-2 w-[232px] rounded-xl p-3 z-50">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[12px] font-medium">
              {editingGroupId ? "编辑分组" : "新建分组"}
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)] tabular-nums">
              {groupName.length}/12
            </span>
          </div>
          <input
            ref={nameInputRef}
            type="text"
            maxLength={12}
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSubmitGroup();
            }}
            placeholder="输入分组名称（最多 12 字）"
            className="w-full px-2.5 py-1.5 rounded-lg text-[12px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none mb-2.5 text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <div className="text-[11px] text-[var(--text-secondary)] mb-1.5">标签颜色</div>
          <div className="flex items-center gap-2 mb-3">
            {SWATCH_COLORS.map((hex) => {
              const selected = hex.toLowerCase() === groupColor.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setGroupColor(hex)}
                  style={{ background: hex }}
                  className={`w-5 h-5 rounded-full transition transform ${
                    selected
                      ? "scale-110 ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-slate-800"
                      : "hover:scale-105"
                  }`}
                />
              );
            })}
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setOpenPopover(null)}
              className="px-2.5 py-1 rounded-lg text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] transition"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSubmitGroup}
              className="px-3 py-1 rounded-lg text-[11.5px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition"
            >
              保存
            </button>
          </div>
        </div>
      )}

      {/* CONTEXT MENU: Group Actions */}
      {openPopover === "group-context" && contextMenu && ctxGroup && (
        <div
          className="fluent-popover fixed w-[132px] rounded-xl p-1 z-[90]"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
        >
          <button
            type="button"
            onClick={() => openEditEditor(ctxGroup)}
            className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] hover:bg-[var(--surface-hover)] flex items-center gap-2 transition"
          >
            <svg className="w-3.5 h-3.5 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            <span>编辑分组</span>
          </button>
          {!ctxGroup.isDefault && (
            <button
              type="button"
              onClick={() => {
                setOpenPopover(null);
                onRequestDeleteGroup(ctxGroup.id);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] text-red-600 dark:text-red-400 hover:bg-red-500/10 flex items-center gap-2 transition"
            >
              <TrashIcon className="w-3.5 h-3.5 opacity-80" />
              <span>删除分组</span>
            </button>
          )}
        </div>
      )}
    </nav>
  );
};
