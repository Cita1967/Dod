import React, { useMemo, useState } from "react";
import { getRelativeDateISO } from "../types";

interface FluentCalendarProps {
  value: string; // YYYY-MM-DD or ""
  onChange: (nextIso: string) => void;
  onClose: () => void;
}

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

function toISO(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export const FluentCalendar: React.FC<FluentCalendarProps> = ({ value, onChange, onClose }) => {
  const todayISO = getRelativeDateISO(0);
  const initialDate = useMemo(() => {
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m] = value.split("-").map(Number);
      return { year: y, month: m - 1 };
    }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  }, [value]);

  const [viewYear, setViewYear] = useState(initialDate.year);
  const [viewMonth, setViewMonth] = useState(initialDate.month);

  const cells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    // Monday = 0 ... Sunday = 6
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    const list: { iso: string; day: number; inMonth: boolean }[] = [];
    for (let i = startOffset - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      const dt = new Date(viewYear, viewMonth - 1, d);
      list.push({
        iso: toISO(dt.getFullYear(), dt.getMonth(), dt.getDate()),
        day: d,
        inMonth: false,
      });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      list.push({ iso: toISO(viewYear, viewMonth, d), day: d, inMonth: true });
    }
    const remaining = 42 - list.length;
    for (let d = 1; d <= remaining; d++) {
      const dt = new Date(viewYear, viewMonth + 1, d);
      list.push({
        iso: toISO(dt.getFullYear(), dt.getMonth(), dt.getDate()),
        day: d,
        inMonth: false,
      });
    }
    return list;
  }, [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const dt = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(dt.getFullYear());
    setViewMonth(dt.getMonth());
  };

  const selectAndClose = (iso: string) => {
    onChange(iso);
    onClose();
  };

  return (
    <div className="w-[218px] p-2 space-y-2 select-none">
      {/* Quick Shortcuts Row */}
      <div className="grid grid-cols-4 gap-1">
        {[
          { label: "今天", val: getRelativeDateISO(0) },
          { label: "明天", val: getRelativeDateISO(1) },
          { label: "本周", val: getRelativeDateISO(4) },
          { label: "清除", val: "" },
        ].map((q) => {
          const active = q.val !== "" && value === q.val;
          return (
            <button
              key={q.label}
              type="button"
              onClick={() => selectAndClose(q.val)}
              className={`py-1 rounded-lg text-[10.5px] font-medium transition ${
                active
                  ? "bg-blue-600 text-white"
                  : q.val === ""
                    ? "bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10"
                    : "bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-blue-500/15"
              }`}
            >
              {q.label}
            </button>
          );
        })}
      </div>

      {/* Month Navigator */}
      <div className="flex items-center justify-between px-1">
        <button
          type="button"
          onClick={() => shiftMonth(-1)}
          className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 3.5L5.5 8 10 12.5" />
          </svg>
        </button>
        <span className="text-[11.5px] font-semibold tabular-nums text-[var(--text-primary)]">
          {viewYear} 年 {viewMonth + 1} 月
        </span>
        <button
          type="button"
          onClick={() => shiftMonth(1)}
          className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3.5L10.5 8 6 12.5" />
          </svg>
        </button>
      </div>

      {/* Weekday Header */}
      <div className="grid grid-cols-7 text-center text-[10px] text-[var(--text-muted)]">
        {WEEKDAYS.map((w) => (
          <div key={w} className="py-0.5">
            {w}
          </div>
        ))}
      </div>

      {/* Calendar Grid */}
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {cells.map((cell) => {
          const isSelected = value === cell.iso;
          const isToday = todayISO === cell.iso;
          return (
            <button
              key={cell.iso}
              type="button"
              onClick={() => selectAndClose(cell.iso)}
              className={`h-[24px] rounded-lg text-[11px] tabular-nums flex items-center justify-center transition ${
                isSelected
                  ? "bg-blue-600 text-white font-semibold shadow-sm"
                  : isToday
                    ? "ring-1 ring-blue-500/70 text-blue-600 dark:text-blue-400 font-semibold hover:bg-blue-500/15"
                    : cell.inMonth
                      ? "text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                      : "text-[var(--text-muted)] opacity-45 hover:opacity-80 hover:bg-[var(--surface-hover)]"
              }`}
            >
              {cell.day}
            </button>
          );
        })}
      </div>
    </div>
  );
};
