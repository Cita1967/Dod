import React, { useState } from "react";
import { formatDueBadge, type Group } from "../types";
import { FluentCalendar } from "./FluentCalendar";
import { CalendarIcon, PlusIcon } from "./Icons";

interface QuickAddBarProps {
  inputRef: React.RefObject<HTMLInputElement>;
  groups: Group[];
  effectiveGroup: Group;
  quickAddShortcut: string;
  compact?: boolean;
  openPopover: string | null;
  setOpenPopover: (id: string | null) => void;
  onSelectQuickGroup: (groupId: string) => void;
  onCreateTask: (title: string, dueDate: string) => void;
  onFocusInput: () => void;
  onEscapeBlur: () => void;
}

export const QuickAddBar: React.FC<QuickAddBarProps> = ({
  inputRef,
  groups,
  effectiveGroup,
  quickAddShortcut,
  compact = false,
  openPopover,
  setOpenPopover,
  onSelectQuickGroup,
  onCreateTask,
  onFocusInput,
  onEscapeBlur,
}) => {
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [isFocused, setIsFocused] = useState(false);

  const dueInfo = formatDueBadge(dueDate);

  const handleSubmit = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    onCreateTask(trimmed, dueDate);
    setTitle("");
    setDueDate("");
    // Keep focus in input for continuous task entry
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <footer className="h-[44px] px-2.5 flex items-center gap-1.5 shrink-0 border-t border-[var(--acrylic-divider)] relative">
      <div className="flex-1 flex items-center bg-[var(--input-bg)] border border-[var(--acrylic-divider)] focus-within:border-blue-500/80 focus-within:ring-2 focus-within:ring-blue-500/15 rounded-xl px-2.5 h-[32px] transition min-w-0">
        <PlusIcon className="w-3.5 h-3.5 text-[var(--text-muted)] mr-1.5 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onFocus={() => {
            setIsFocused(true);
            onFocusInput();
          }}
          onBlur={() => setIsFocused(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleSubmit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              inputRef.current?.blur();
              onEscapeBlur();
            }
          }}
          placeholder="输入待办，回车创建…"
          autoComplete="off"
          className="w-full min-w-0 bg-transparent text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />

        {!isFocused && !title && (
          <kbd className="text-[9.5px] px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 text-[var(--text-muted)] font-mono shrink-0 ml-1">
            {quickAddShortcut}
          </kbd>
        )}

        {/* Quick Due-Date Picker Trigger (hidden in compact 88px mini window so popovers never clip) */}
        {!compact && (
          <button
            type="button"
            data-popover-trigger
            title="设置截止日期"
            onClick={(e) => {
              e.stopPropagation();
              setOpenPopover(openPopover === "quick-due" ? null : "quick-due");
            }}
            className={`ml-1 px-1 h-6 rounded-md flex items-center gap-1 transition shrink-0 ${dueDate
                ? "text-blue-500 bg-blue-500/10"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              }`}
          >
            <CalendarIcon className="w-3 h-3" />
            {dueDate && (
              <span className="text-[10px] font-medium">
                {dueInfo ? dueInfo.text.replace("截止", "") : dueDate.slice(5)}
              </span>
            )}
          </button>
        )}

        {/* Quick Group Picker Trigger */}
        {compact ? (
          <span
            title={`新建任务归属分组：${effectiveGroup.name}`}
            className="ml-1.5 w-2 h-2 rounded-full shrink-0"
            style={{ background: effectiveGroup.color }}
          />
        ) : (
          <button
            type="button"
            data-popover-trigger
            title={`归属分组：${effectiveGroup.name}（点击切换）`}
            onClick={(e) => {
              e.stopPropagation();
              setOpenPopover(openPopover === "quick-group" ? null : "quick-group");
            }}
            className="ml-0.5 px-1 h-6 rounded-md flex items-center justify-center hover:bg-[var(--surface-hover)] transition shrink-0"
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: effectiveGroup.color }}
            />
          </button>
        )}
      </div>

      {/* POPOVER: Quick Due Date Picker (Custom Fluent Calendar) */}
      {openPopover === "quick-due" && (
        <div className="fluent-popover absolute bottom-[46px] right-2 rounded-2xl overflow-hidden z-50">
          <FluentCalendar
            value={dueDate}
            onChange={(val) => {
              setDueDate(val);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            onClose={() => setOpenPopover(null)}
          />
        </div>
      )}

      {/* POPOVER: Quick Group Selector */}
      {openPopover === "quick-group" && (
        <div className="fluent-popover absolute bottom-[46px] right-2 w-40 rounded-xl p-1.5 z-50">
          <div className="px-2 py-1 text-[10.5px] text-[var(--text-muted)]">新建任务归属分组</div>
          <div className="space-y-0.5 max-h-40 overflow-y-auto task-scroll">
            {groups.map((g) => {
              const selected = g.id === effectiveGroup.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    onSelectQuickGroup(g.id);
                    setOpenPopover(null);
                    inputRef.current?.focus();
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11.5px] hover:bg-[var(--surface-hover)] flex items-center justify-between ${selected ? "bg-[var(--surface-active)] font-medium text-blue-600 dark:text-blue-400" : ""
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
    </footer>
  );
};
