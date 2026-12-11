import React, { useEffect, useRef, useState } from "react";
import { formatDueBadge, getRelativeDateISO, type Group, type Task, type ViewMode } from "../types";
import { FluentCalendar } from "./FluentCalendar";
import { CalendarIcon, PinIcon, TrashIcon } from "./Icons";

interface TaskListProps {
  activeGroupId: string;
  viewMode: ViewMode;
  groups: Group[];
  activeTasks: Task[];
  completedTasks: Task[];
  completedExpanded: boolean;
  expandedTaskId: string | null;
  pendingCompleteIds: Set<string>;
  draggedTaskId: string | null;
  quickAddShortcut: string;
  setDraggedTaskId: (id: string | null) => void;
  setHoveredDropGroupId: (id: string | null) => void;
  setExpandedTaskId: (id: string | null) => void;
  onCheckboxClick: (taskId: string) => void;
  onCancelPendingComplete: (taskId: string) => void;
  onTogglePin: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onUpdateTask: (taskId: string, patch: Partial<Task>) => void;
  onReorderTasks: (sourceId: string, targetId: string, insertBefore: boolean) => void;
  onDropTaskToGroup: (taskId: string, groupId: string) => void;
  onToggleCompletedDrawer: () => void;
  onClearCompleted: () => void;
  onRestoreTask: (taskId: string) => void;
}

type InlinePopover =
  | { kind: "group"; taskId: string; x: number; y: number }
  | { kind: "note"; taskId: string; x: number; y: number }
  | { kind: "due"; taskId: string; x: number; y: number };

const GRID_GAP = 8;
const MIN_BOARD_CARD_WIDTH = 148;

export const TaskList: React.FC<TaskListProps> = ({
  activeGroupId,
  viewMode,
  groups,
  activeTasks,
  completedTasks,
  completedExpanded,
  expandedTaskId,
  pendingCompleteIds,
  draggedTaskId,
  quickAddShortcut,
  setDraggedTaskId,
  setHoveredDropGroupId,
  setExpandedTaskId,
  onCheckboxClick,
  onCancelPendingComplete,
  onTogglePin,
  onDeleteTask,
  onUpdateTask,
  onReorderTasks,
  onDropTaskToGroup,
  onToggleCompletedDrawer,
  onClearCompleted,
  onRestoreTask,
}) => {
  const mainRef = useRef<HTMLElement>(null);
  const [gridCols, setGridCols] = useState(2);
  const [inlinePop, setInlinePop] = useState<InlinePopover | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);
  const noteAreaRef = useRef<HTMLTextAreaElement>(null);
  const suppressClickRef = useRef(false);

  const dragSessionRef = useRef<{
    taskId: string;
    startX: number;
    startY: number;
    active: boolean;
    lastSwapKey: string;
  } | null>(null);

  const pinnedTasks = activeTasks.filter((t) => t.isPinned);
  const regularTasks = activeTasks.filter((t) => !t.isPinned);
  const isGrid = viewMode === "grid";

  // Adaptive column count for Grid Board view: always >= 2 columns, scales smoothly to 3/4/5+ columns as window widens
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const computeCols = () => {
      const innerWidth = Math.max(0, el.clientWidth - 16);
      const cols = Math.max(
        2,
        Math.floor((innerWidth + GRID_GAP) / (MIN_BOARD_CARD_WIDTH + GRID_GAP))
      );
      setGridCols(cols);
    };
    computeCols();
    const ro = new ResizeObserver(computeCols);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const getGroup = (id: string) =>
    groups.find((g) => g.id === id) || groups.find((g) => g.isDefault) || groups[0];

  // Auto-focus note editor when inline note popover opens
  useEffect(() => {
    if (inlinePop?.kind === "note") {
      setTimeout(() => {
        const el = noteAreaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      }, 20);
    }
  }, [inlinePop]);

  // Close inline badge popover on outside pointerdown or Esc
  useEffect(() => {
    if (!inlinePop) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-inline-task-pop]") && !target.closest("[data-inline-badge]")) {
        setInlinePop(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setInlinePop(null);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [inlinePop]);

  // Pointer-based smooth press-and-drag task reordering + cross-group drop
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session) return;

      const dist = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);
      if (!session.active && dist >= 6) {
        session.active = true;
        suppressClickRef.current = true;
        setInlinePop(null);
        setDraggedTaskId(session.taskId);
      }

      if (!session.active) return;
      setGhostPos({ x: e.clientX, y: e.clientY });

      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;

      // 1. Check if hovering over a top group capsule for cross-group drop
      const groupTarget = el?.closest("[data-group-drop-id]") as HTMLElement | null;
      const groupId = groupTarget?.dataset.groupDropId ?? null;
      setHoveredDropGroupId(groupId);
      if (groupId) return;

      // 2. Otherwise check if hovering over another task row/card to live-reorder
      const taskRowEl = el?.closest("[data-task-row-id]") as HTMLElement | null;
      const targetTaskId = taskRowEl?.dataset.taskRowId;
      if (targetTaskId && targetTaskId !== session.taskId && taskRowEl) {
        const rect = taskRowEl.getBoundingClientRect();
        const insertBefore =
          viewMode === "grid"
            ? e.clientX < rect.left + rect.width / 2
            : e.clientY < rect.top + rect.height / 2;
        const swapKey = `${targetTaskId}:${insertBefore ? "before" : "after"}`;
        if (session.lastSwapKey !== swapKey) {
          session.lastSwapKey = swapKey;
          onReorderTasks(session.taskId, targetTaskId, insertBefore);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session) return;
      const wasActive = session.active;
      const draggedId = session.taskId;
      dragSessionRef.current = null;
      setGhostPos(null);
      setHoveredDropGroupId(null);

      if (wasActive) {
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const groupTarget = el?.closest("[data-group-drop-id]") as HTMLElement | null;
        const dropGroupId = groupTarget?.dataset.groupDropId;
        if (dropGroupId) {
          onDropTaskToGroup(draggedId, dropGroupId);
        }
        setDraggedTaskId(null);
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);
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
  }, [viewMode, onReorderTasks, onDropTaskToGroup, setDraggedTaskId, setHoveredDropGroupId]);

  const openAnchoredPopover = (
    kind: "group" | "note" | "due",
    taskId: string,
    anchorEl: HTMLElement
  ) => {
    const rect = anchorEl.getBoundingClientRect();
    const popW = kind === "note" ? 236 : kind === "due" ? 220 : 168;
    const popH = kind === "note" ? 132 : kind === "due" ? 248 : 176;
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - popW - 8));
    const preferBelow = rect.bottom + 6 + popH <= window.innerHeight - 10;
    const y = preferBelow
      ? rect.bottom + 5
      : Math.max(8, rect.top - popH - 5);

    setInlinePop((prev) =>
      prev && prev.kind === kind && prev.taskId === taskId ? null : { kind, taskId, x, y }
    );
  };

  const renderTaskRow = (task: Task) => {
    const isPending = pendingCompleteIds.has(task.id);
    const isExpanded = expandedTaskId === task.id && !isPending;
    const dueInfo = formatDueBadge(task.dueDate);
    const grp = getGroup(task.groupId);
    const isDragging = draggedTaskId === task.id;

    const hasMeta =
      Boolean(dueInfo) ||
      Boolean(task.note && task.note.trim()) ||
      activeGroupId === "all" ||
      task.isPinned;

    const renderRowActions = () => (
      <div className="silent-fade flex items-center gap-0.5 opacity-0 group-hover/row:opacity-100 transition-opacity duration-150 shrink-0">
        <button
          type="button"
          title={task.isPinned ? "取消置顶" : "置顶任务"}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin(task.id);
          }}
          className={`w-5 h-5 rounded-md flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition ${
            task.isPinned
              ? "text-blue-500"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PinIcon filled={task.isPinned} className="w-3 h-3" />
        </button>
        <button
          type="button"
          title="删除任务"
          onClick={(e) => {
            e.stopPropagation();
            onDeleteTask(task.id);
          }}
          className="w-5 h-5 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 transition"
        >
          <TrashIcon className="w-3 h-3" />
        </button>
      </div>
    );

    return (
      <div
        key={task.id}
        data-task-row-id={task.id}
        onPointerDown={(e) => {
          if (e.button !== 0 || isExpanded || isPending) return;
          const target = e.target as HTMLElement;
          if (
            target.closest("button") ||
            target.closest("input") ||
            target.closest("textarea") ||
            target.closest("select") ||
            target.closest("[data-inline-badge]")
          ) {
            return;
          }
          dragSessionRef.current = {
            taskId: task.id,
            startX: e.clientX,
            startY: e.clientY,
            active: false,
            lastSwapKey: "",
          };
        }}
        style={isGrid && isExpanded ? { gridColumn: "1 / -1" } : undefined}
        className={`task-row group/row relative rounded-xl transition-[background-color,opacity,transform] duration-150 ${
          isDragging ? "opacity-35 scale-[0.985] ring-1 ring-dashed ring-blue-500/50" : ""
        } ${
          isGrid
            ? isExpanded
              ? "bg-[var(--surface-hover)] ring-1 ring-blue-500/35 border border-transparent overflow-hidden"
              : "bg-[var(--input-bg)] border border-[var(--acrylic-divider)] hover:border-blue-500/35 hover:bg-[var(--surface-hover)] flex flex-col justify-between min-h-[82px] overflow-hidden"
            : isExpanded
              ? "bg-[var(--surface-hover)] ring-1 ring-blue-500/30 border border-transparent my-1"
              : "border border-transparent hover:bg-[var(--surface-hover)]"
        }`}
      >
        {/* Main Row / Card Body */}
        <div
          className={
            isGrid && !isExpanded
              ? "flex-1 flex flex-col justify-between px-2.5 py-2 relative overflow-hidden"
              : "flex items-start gap-2 px-2 py-1.5 relative overflow-hidden rounded-xl"
          }
        >
          {isGrid && !isExpanded ? (
            <>
              {/* Grid Card Top: Checkbox + Full-Width Title + Optional Note Snippet */}
              <div className="flex items-start gap-2 min-w-0">
                <button
                  type="button"
                  title={isPending ? "点击撤销完成" : "标记完成"}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCheckboxClick(task.id);
                  }}
                  className={`mt-[2px] w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                    isPending
                      ? "is-checked bg-blue-500 border-blue-500 text-white"
                      : "border-slate-400/70 dark:border-slate-500 hover:border-blue-500 hover:bg-blue-500/10 text-transparent"
                  }`}
                >
                  <svg
                    className="w-3 h-3"
                    viewBox="0 0 14 14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path className="check-path" d="M2.8 7.4L5.6 10.2L11.2 4.2" />
                  </svg>
                </button>

                <div
                  onClick={() => {
                    if (suppressClickRef.current) return;
                    if (isPending) {
                      onCancelPendingComplete(task.id);
                      return;
                    }
                    setInlinePop(null);
                    setExpandedTaskId(task.id);
                  }}
                  className="flex-1 min-w-0 cursor-pointer"
                >
                  <div
                    className={`text-[12px] font-medium leading-[1.42] line-clamp-3 transition-colors break-words ${
                      isPending ? "line-through text-[var(--text-muted)]" : "text-[var(--text-primary)]"
                    }`}
                  >
                    {task.title}
                  </div>
                  {task.note && task.note.trim() && (
                    <div
                      data-inline-badge
                      onClick={(e) => {
                        e.stopPropagation();
                        openAnchoredPopover("note", task.id, e.currentTarget);
                      }}
                      title={`${task.note}\n（点击直接查看或编辑备注）`}
                      className="text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] line-clamp-1 mt-1 transition cursor-pointer"
                    >
                      {task.note.trim()}
                    </div>
                  )}
                </div>
              </div>

              {/* Grid Card Footer: Direct-Click Badges Left + Hover Actions Right */}
              <div className="mt-2 pt-0.5 flex items-center justify-between gap-1 min-h-[20px]">
                <div className="flex flex-wrap items-center gap-1 min-w-0 flex-1">
                  {task.isPinned && (
                    <button
                      type="button"
                      data-inline-badge
                      title="点击取消置顶"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePin(task.id);
                      }}
                      className="inline-flex items-center text-[9.5px] font-medium text-blue-600 dark:text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 px-1 py-[1px] rounded transition cursor-pointer"
                    >
                      置顶
                    </button>
                  )}

                  {dueInfo && (
                    <button
                      type="button"
                      data-inline-badge
                      title="点击快捷修改截止日期"
                      onClick={(e) => {
                        e.stopPropagation();
                        openAnchoredPopover("due", task.id, e.currentTarget);
                      }}
                      className={`inline-flex items-center text-[9.5px] px-1 py-[1px] rounded transition cursor-pointer ${
                        dueInfo.urgent
                          ? "bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 font-medium"
                          : "bg-black/[0.04] dark:bg-white/[0.07] hover:bg-blue-500/15 hover:text-blue-500 text-[var(--text-secondary)]"
                      }`}
                    >
                      {dueInfo.text}
                    </button>
                  )}

                  {activeGroupId === "all" && grp && (
                    <button
                      type="button"
                      data-inline-badge
                      title="点击直接切换分类"
                      onClick={(e) => {
                        e.stopPropagation();
                        openAnchoredPopover("group", task.id, e.currentTarget);
                      }}
                      className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 px-1 py-[1px] -mx-0.5 rounded transition cursor-pointer max-w-full"
                    >
                      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: grp.color }} />
                      <span className="truncate">{grp.name}</span>
                    </button>
                  )}
                </div>

                {isPending ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCancelPendingComplete(task.id);
                    }}
                    className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-blue-500/15 text-blue-600 dark:text-blue-400 hover:bg-blue-500/25 transition shrink-0"
                  >
                    撤销
                  </button>
                ) : (
                  renderRowActions()
                )}
              </div>

              {isPending && (
                <div className="countdown-bar absolute bottom-0 left-0 right-0 h-[2px] bg-blue-500/80" />
              )}
            </>
          ) : (
            <>
              {/* 16px Rounded Checkbox */}
              <button
                type="button"
                title={isPending ? "点击撤销完成" : "标记完成"}
                onClick={(e) => {
                  e.stopPropagation();
                  onCheckboxClick(task.id);
                }}
                className={`mt-[2px] w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                  isPending
                    ? "is-checked bg-blue-500 border-blue-500 text-white"
                    : "border-slate-400/70 dark:border-slate-500 hover:border-blue-500 hover:bg-blue-500/10 text-transparent"
                }`}
              >
                <svg
                  className="w-3 h-3"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path className="check-path" d="M2.8 7.4L5.6 10.2L11.2 4.2" />
                </svg>
              </button>

              {/* Full-Width Content Column: Title spans to the right edge; Meta + Actions share the bottom row */}
              <div
                onClick={() => {
                  if (suppressClickRef.current) return;
                  if (isPending) {
                    onCancelPendingComplete(task.id);
                    return;
                  }
                  setInlinePop(null);
                  setExpandedTaskId(isExpanded ? null : task.id);
                }}
                className="flex-1 min-w-0 cursor-pointer"
              >
                <div
                  className={`text-[12.5px] font-medium leading-[1.42] line-clamp-2 transition-colors ${
                    isPending ? "line-through text-[var(--text-muted)]" : "text-[var(--text-primary)]"
                  }`}
                >
                  {task.title}
                </div>

                {hasMeta && !isExpanded && (
                  <div className="mt-1 flex items-center justify-between gap-2 min-h-[20px]">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                      {task.isPinned && (
                        <button
                          type="button"
                          data-inline-badge
                          title="点击取消置顶"
                          onClick={(e) => {
                            e.stopPropagation();
                            onTogglePin(task.id);
                          }}
                          className="inline-flex items-center gap-0.5 text-[10px] font-medium text-blue-600 dark:text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 px-1.5 py-[1px] rounded transition cursor-pointer"
                        >
                          置顶
                        </button>
                      )}

                      {dueInfo && (
                        <button
                          type="button"
                          data-inline-badge
                          title="点击快捷修改截止日期"
                          onClick={(e) => {
                            e.stopPropagation();
                            openAnchoredPopover("due", task.id, e.currentTarget);
                          }}
                          className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-[1px] rounded transition cursor-pointer ${
                            dueInfo.urgent
                              ? "bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 font-medium"
                              : "bg-black/[0.04] dark:bg-white/[0.07] hover:bg-blue-500/15 hover:text-blue-500 text-[var(--text-secondary)]"
                          }`}
                        >
                          {dueInfo.text}
                        </button>
                      )}

                      {task.note && task.note.trim() && (
                        <button
                          type="button"
                          data-inline-badge
                          title={`${task.note}\n（点击直接查看或编辑备注）`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openAnchoredPopover("note", task.id, e.currentTarget);
                          }}
                          className="inline-flex items-center gap-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 px-1 py-[1px] -mx-0.5 rounded transition cursor-pointer"
                        >
                          <svg className="w-2.5 h-2.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <path d="M3 4h10M3 8h10M3 12h6" />
                          </svg>
                          <span>备注</span>
                        </button>
                      )}

                      {activeGroupId === "all" && grp && (
                        <button
                          type="button"
                          data-inline-badge
                          title="点击直接切换分类"
                          onClick={(e) => {
                            e.stopPropagation();
                            openAnchoredPopover("group", task.id, e.currentTarget);
                          }}
                          className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 px-1.5 py-[1px] -mx-0.5 rounded transition cursor-pointer"
                        >
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: grp.color }} />
                          <span>{grp.name}</span>
                        </button>
                      )}
                    </div>

                    {/* Pin + Delete placed at bottom-right inline with metadata */}
                    {!isPending && renderRowActions()}
                  </div>
                )}
              </div>

              {/* Pending 1.2s undo pill OR fallback bottom-right hover actions when row has no metadata line */}
              {isPending ? (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCancelPendingComplete(task.id);
                    }}
                    className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-500/15 text-blue-600 dark:text-blue-400 hover:bg-blue-500/25 transition shrink-0"
                  >
                    撤销
                  </button>
                  <div className="countdown-bar absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-blue-500/80" />
                </>
              ) : !hasMeta && !isExpanded ? (
                <div className="silent-fade absolute bottom-1 right-1.5 flex items-center gap-0.5 opacity-0 group-hover/row:opacity-100 transition-opacity duration-150 rounded-md bg-[var(--popover-bg)]/90 backdrop-blur-sm px-0.5 shadow-sm">
                  <button
                    type="button"
                    title={task.isPinned ? "取消置顶" : "置顶任务"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(task.id);
                    }}
                    className={`w-5 h-5 rounded-md flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition ${
                      task.isPinned
                        ? "text-blue-500"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <PinIcon filled={task.isPinned} className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="删除任务"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteTask(task.id);
                    }}
                    className="w-5 h-5 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 transition"
                  >
                    <TrashIcon className="w-3 h-3" />
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Inline Accordion Edit Drawer */}
        {isExpanded && (
          <div className="px-2.5 pb-2.5 pt-1.5 space-y-2 border-t border-[var(--acrylic-divider)] animate-[popIn_150ms_ease]">
            <input
              type="text"
              value={task.title}
              placeholder="任务标题"
              onChange={(e) => onUpdateTask(task.id, { title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") setExpandedTaskId(null);
              }}
              className="w-full px-2 py-1 rounded-lg text-[12px] font-medium bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none text-[var(--text-primary)]"
            />
            <textarea
              rows={2}
              value={task.note}
              placeholder="补充任务备注、背景或检查项…"
              onChange={(e) => onUpdateTask(task.id, { note: e.target.value })}
              className="w-full px-2 py-1 rounded-lg text-[11.5px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-none leading-relaxed"
            />
            <div className="flex items-center gap-1.5">
              {/* Custom Fluent Group Dropdown Trigger */}
              <button
                type="button"
                data-inline-badge
                onClick={(e) => {
                  e.stopPropagation();
                  openAnchoredPopover("group", task.id, e.currentTarget);
                }}
                className="flex-1 min-w-0 px-2 py-1.5 rounded-lg text-[11.5px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] hover:border-blue-500/60 text-[var(--text-primary)] flex items-center justify-between gap-1.5 transition cursor-pointer"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ background: grp?.color ?? "#64748B" }}
                  />
                  <span className="truncate">{grp?.name ?? "默认"}</span>
                </span>
                <svg
                  className="w-3 h-3 text-[var(--text-muted)] shrink-0"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </button>

              {/* Custom Fluent Date Picker Trigger */}
              <button
                type="button"
                data-inline-badge
                onClick={(e) => {
                  e.stopPropagation();
                  openAnchoredPopover("due", task.id, e.currentTarget);
                }}
                className="px-2 py-1.5 rounded-lg text-[11.5px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] hover:border-blue-500/60 text-[var(--text-primary)] flex items-center gap-1.5 transition shrink-0 cursor-pointer tabular-nums"
              >
                <CalendarIcon className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                <span className={task.dueDate ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}>
                  {task.dueDate ? task.dueDate.replace(/-/g, "/") : "截止日期"}
                </span>
              </button>
            </div>
            <div className="flex items-center justify-between pt-0.5">
              <div className="flex items-center gap-1">
                {[
                  { label: "今天", val: getRelativeDateISO(0) },
                  { label: "明天", val: getRelativeDateISO(1) },
                  { label: "清除", val: "" },
                ].map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => onUpdateTask(task.id, { dueDate: q.val })}
                    className="px-1.5 py-0.5 rounded text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-blue-500 transition"
                  >
                    {q.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setExpandedTaskId(null)}
                className="px-2.5 py-0.5 rounded-lg text-[11px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition"
              >
                收起
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const activeGroupName =
    activeGroupId === "all" ? "全部待办" : `「${getGroup(activeGroupId)?.name ?? "默认"}」`;
  const popTask = inlinePop ? activeTasks.find((t) => t.id === inlinePop.taskId) ?? null : null;
  const draggedTask = draggedTaskId ? activeTasks.find((t) => t.id === draggedTaskId) ?? null : null;

  const gridStyle: React.CSSProperties | undefined = isGrid
    ? {
        display: "grid",
        gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
        gap: `${GRID_GAP}px`,
      }
    : undefined;

  return (
    <main ref={mainRef} className="task-scroll flex-1 overflow-y-auto px-2 py-2 space-y-1.5 min-h-0">
      {/* Pinned Tasks */}
      {pinnedTasks.length > 0 && (
        <div style={gridStyle} className={isGrid ? "" : "space-y-0.5"}>
          {pinnedTasks.map(renderTaskRow)}
        </div>
      )}

      {/* Faint Pinned Divider */}
      {pinnedTasks.length > 0 && regularTasks.length > 0 && (
        <div className="py-1 px-2 flex items-center gap-2">
          <div className="flex-1 h-px bg-[var(--acrylic-divider)]" />
          <span className="text-[10px] text-[var(--text-muted)] tracking-wider">常规待办</span>
          <div className="flex-1 h-px bg-[var(--acrylic-divider)]" />
        </div>
      )}

      {/* Regular Tasks */}
      {regularTasks.length > 0 && (
        <div style={gridStyle} className={isGrid ? "" : "space-y-0.5"}>
          {regularTasks.map(renderTaskRow)}
        </div>
      )}

      {/* Calm Empty State */}
      {activeTasks.length === 0 && (
        <div className="py-10 px-4 flex flex-col items-center justify-center text-center">
          <div className="w-11 h-11 rounded-2xl bg-blue-500/10 flex items-center justify-center mb-2.5">
            <svg
              className="w-5 h-5 text-blue-500/80"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M9 11l3 3L22 4" />
              <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
            </svg>
          </div>
          <p className="text-[12.5px] font-medium text-[var(--text-primary)]">
            {activeGroupName}已清空
          </p>
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            在下方输入待办并回车，或按 {quickAddShortcut} 快速记录
          </p>
        </div>
      )}

      {/* Collapsible Completed Drawer */}
      {completedTasks.length > 0 && (
        <div className="pt-2 mt-2 border-t border-[var(--acrylic-divider)]">
          <div className="flex items-center justify-between px-1.5 py-1">
            <button
              type="button"
              onClick={onToggleCompletedDrawer}
              className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
            >
              <svg
                className="w-3.5 h-3.5 transition-transform duration-150"
                style={{ transform: completedExpanded ? "rotate(90deg)" : "rotate(0deg)" }}
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 4l4 4-4 4" />
              </svg>
              <span>已完成 ({completedTasks.length})</span>
            </button>
            <button
              type="button"
              onClick={onClearCompleted}
              className="silent-fade text-[10.5px] text-[var(--text-muted)] hover:text-red-500 transition px-1.5 py-0.5 rounded hover:bg-red-500/10"
            >
              一键清理
            </button>
          </div>

          {completedExpanded && (
            <div className="mt-1 space-y-0.5">
              {completedTasks.map((task) => (
                <div
                  key={task.id}
                  className="group/done flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--surface-hover)] transition"
                >
                  <button
                    type="button"
                    title="还原为未完成"
                    onClick={() => onRestoreTask(task.id)}
                    className="is-checked w-4 h-4 rounded-[5px] bg-slate-400/60 dark:bg-slate-600/80 text-white flex items-center justify-center shrink-0 hover:bg-blue-500 transition"
                  >
                    <svg
                      className="w-3 h-3"
                      viewBox="0 0 14 14"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path className="check-path" d="M2.8 7.4L5.6 10.2L11.2 4.2" />
                    </svg>
                  </button>
                  <span className="flex-1 min-w-0 text-[12px] line-through text-[var(--text-muted)] truncate">
                    {task.title}
                  </span>
                  <button
                    type="button"
                    title="删除任务"
                    onClick={() => onDeleteTask(task.id)}
                    className="silent-fade opacity-0 group-hover/done:opacity-100 w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-red-500 transition text-[11px]"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* INLINE DIRECT POPOVER: Group Picker */}
      {inlinePop?.kind === "group" && popTask && (
        <div
          data-inline-task-pop
          className="fluent-popover fixed z-[95] w-[168px] rounded-xl p-1.5"
          style={{ left: `${inlinePop.x}px`, top: `${inlinePop.y}px` }}
        >
          <div className="px-2 py-1 text-[10px] font-medium text-[var(--text-muted)]">
            切换分类
          </div>
          <div className="space-y-0.5 max-h-40 overflow-y-auto task-scroll">
            {groups.map((g) => {
              const selected = g.id === popTask.groupId;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    onUpdateTask(popTask.id, { groupId: g.id });
                    setInlinePop(null);
                  }}
                  className={`w-full text-left px-2 py-1.5 rounded-lg text-[11.5px] hover:bg-[var(--surface-hover)] flex items-center justify-between transition ${
                    selected ? "bg-[var(--surface-active)] font-medium text-blue-600 dark:text-blue-400" : ""
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: g.color }} />
                    <span className="truncate">{g.name}</span>
                  </span>
                  {selected && <span className="text-[11px]">✓</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* INLINE DIRECT POPOVER: Quick Note Editor */}
      {inlinePop?.kind === "note" && popTask && (
        <div
          data-inline-task-pop
          className="fluent-popover fixed z-[95] w-[236px] rounded-xl p-2.5 space-y-1.5"
          style={{ left: `${inlinePop.x}px`, top: `${inlinePop.y}px` }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)]">快捷备注</span>
            <button
              type="button"
              onClick={() => setInlinePop(null)}
              className="text-[10.5px] text-blue-600 dark:text-blue-400 hover:underline font-medium"
            >
              完成
            </button>
          </div>
          <textarea
            ref={noteAreaRef}
            rows={3}
            value={popTask.note}
            placeholder="输入备注内容，实时自动保存…"
            onChange={(e) => onUpdateTask(popTask.id, { note: e.target.value })}
            className="w-full px-2 py-1.5 rounded-lg text-[11.5px] bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus:border-blue-500 focus:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-none leading-relaxed task-scroll"
          />
        </div>
      )}

      {/* INLINE DIRECT POPOVER: Custom Fluent Calendar Picker */}
      {inlinePop?.kind === "due" && popTask && (
        <div
          data-inline-task-pop
          className="fluent-popover fixed z-[95] rounded-2xl overflow-hidden"
          style={{ left: `${inlinePop.x}px`, top: `${inlinePop.y}px` }}
        >
          <FluentCalendar
            value={popTask.dueDate}
            onChange={(nextIso) => onUpdateTask(popTask.id, { dueDate: nextIso })}
            onClose={() => setInlinePop(null)}
          />
        </div>
      )}

      {/* Floating Task Drag Preview following pointer */}
      {draggedTask && ghostPos && (
        <div
          className="fixed z-[110] pointer-events-none max-w-[240px] px-3 py-1.5 rounded-xl text-[12px] font-medium bg-[var(--popover-bg)] text-[var(--text-primary)] border border-blue-500/60 shadow-xl backdrop-blur-md truncate"
          style={{
            left: `${ghostPos.x}px`,
            top: `${ghostPos.y}px`,
            transform: "translate(-50%, -50%) scale(1.02)",
          }}
        >
          {draggedTask.title}
        </div>
      )}
    </main>
  );
};
