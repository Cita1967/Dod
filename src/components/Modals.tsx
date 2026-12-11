import React, { useRef, useState } from "react";
import { getRelativeDateISO, type Group, type Task } from "../types";
import { CloseIcon } from "./Icons";

interface CloseConfirmModalProps {
  onSelectTray: (remember: boolean) => void;
  onSelectQuit: (remember: boolean) => void;
  onCancel: () => void;
}

export const CloseConfirmModal: React.FC<CloseConfirmModalProps> = ({
  onSelectTray,
  onSelectQuit,
  onCancel,
}) => {
  const [remember, setRemember] = useState(false);

  return (
    <div
      className="fixed inset-0 z-[98] bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-3"
      onClick={onCancel}
    >
      <div
        className="fluent-popover w-full max-w-[280px] rounded-2xl p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-[13.5px] font-medium">关闭 Dod</h3>
          <button
            type="button"
            onClick={onCancel}
            className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
          >
            <CloseIcon />
          </button>
        </div>
        <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed mb-3">
          请选择点击关闭按钮时的行为：
        </p>

        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => onSelectTray(remember)}
            className="w-full py-2 px-3 rounded-xl text-[12px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition"
          >
            最小化到右下角托盘
          </button>
          <button
            type="button"
            onClick={() => onSelectQuit(remember)}
            className="w-full py-2 px-3 rounded-xl text-[12px] font-medium bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 transition"
          >
            退出程序
          </button>
        </div>

        <button
          type="button"
          onClick={() => setRemember((v) => !v)}
          className="mt-3 pt-2.5 w-full border-t border-[var(--acrylic-divider)] flex items-center gap-2 cursor-pointer select-none text-left group"
        >
          <span
            className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-all ${
              remember
                ? "is-checked bg-blue-600 border-blue-600 text-white"
                : "border-slate-400/70 dark:border-slate-500 group-hover:border-blue-500 text-transparent"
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
          </span>
          <span className="text-[11px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition">
            记住我的选择（可在设置中修改）
          </span>
        </button>
      </div>
    </div>
  );
};

interface DeleteGroupModalProps {
  group: Group;
  taskCount: number;
  onMoveToDefault: () => void;
  onDeleteWithTasks: () => void;
  onCancel: () => void;
}

export const DeleteGroupModal: React.FC<DeleteGroupModalProps> = ({
  group,
  taskCount,
  onMoveToDefault,
  onDeleteWithTasks,
  onCancel,
}) => (
  <div
    className="fixed inset-0 z-[98] bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-3"
    onClick={onCancel}
  >
    <div
      className="fluent-popover w-full max-w-[290px] rounded-2xl p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-start gap-2.5 mb-3">
        <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <path d="M12 9v4M12 17h.01" />
          </svg>
        </div>
        <div>
          <h3 className="text-[13.5px] font-medium">删除分组「{group.name}」</h3>
          <p className="text-[11.5px] text-[var(--text-secondary)] mt-1 leading-relaxed">
            该分组下共有 {taskCount} 条任务。为避免数据丢失，请选择处理方式：
          </p>
        </div>
      </div>
      <div className="space-y-1.5 mt-3">
        <button
          type="button"
          onClick={onMoveToDefault}
          className="w-full py-1.5 px-3 rounded-xl text-[12px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition"
        >
          将任务移至默认分组
        </button>
        <button
          type="button"
          onClick={onDeleteWithTasks}
          className="w-full py-1.5 px-3 rounded-xl text-[12px] font-medium bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 transition"
        >
          连同任务一起删除
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="w-full py-1 px-3 rounded-xl text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] transition"
        >
          取消
        </button>
      </div>
    </div>
  </div>
);

interface ExportModalProps {
  format: "json" | "markdown";
  content: string;
  onClose: () => void;
  onCopied: () => void;
  onDownloaded: (ext: string) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  format,
  content,
  onClose,
  onCopied,
  onDownloaded,
}) => {
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      onCopied();
    } catch {
      const ta = document.createElement("textarea");
      ta.value = content;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      onCopied();
    }
  };

  const handleDownload = () => {
    const ext = format === "json" ? "json" : "md";
    const mime =
      format === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8";
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Dod_备份_${getRelativeDateISO(0)}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onDownloaded(ext);
  };

  return (
    <div
      className="fixed inset-0 z-[98] bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-2.5"
      onClick={onClose}
    >
      <div
        className="fluent-popover w-full max-w-[300px] max-h-[88%] rounded-2xl p-3.5 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-[13px] font-medium">
              {format === "json" ? "导出 JSON" : "导出 Markdown"}
            </h3>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 font-mono">
              {format === "json" ? "JSON" : "MD"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 rounded-lg flex items-center justify-center hover:bg-[var(--surface-hover)] text-[var(--text-secondary)]"
          >
            <CloseIcon />
          </button>
        </div>

        <textarea
          readOnly
          value={content}
          className="selectable flex-1 min-h-[180px] w-full p-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--acrylic-divider)] font-mono text-[10.5px] leading-relaxed text-[var(--text-primary)] focus:outline-none resize-none task-scroll"
        />

        <div className="flex items-center justify-end gap-1.5 mt-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="px-3 py-1.5 rounded-xl text-[11.5px] font-medium bg-[var(--surface-hover)] hover:bg-blue-500/15 hover:text-blue-600 dark:hover:text-blue-400 transition"
          >
            复制
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="px-3 py-1.5 rounded-xl text-[11.5px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition"
          >
            下载文件
          </button>
        </div>
      </div>
    </div>
  );
};

interface ParsedImportPayload {
  groups: Group[];
  tasks: Task[];
}

function parseImportJson(raw: string): { ok: true; data: ParsedImportPayload } | { ok: false; error: string } {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object") {
      return { ok: false, error: "JSON 内容必须是对象格式" };
    }
    const rawGroups = Array.isArray(obj.groups) ? obj.groups : [];
    const rawTasks = Array.isArray(obj.tasks) ? obj.tasks : [];
    if (rawGroups.length === 0 && rawTasks.length === 0) {
      return { ok: false, error: "未在 JSON 中找到有效的 groups 或 tasks 数据" };
    }
    const ts = Date.now();
    const groups: Group[] = rawGroups
      .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === "object" && typeof (g as Record<string, unknown>).id === "string" && typeof (g as Record<string, unknown>).name === "string"))
      .map((g, i) => ({
        id: String(g.id),
        name: String(g.name).slice(0, 12),
        color: typeof g.color === "string" ? g.color : "#3B82F6",
        isDefault: Boolean(g.isDefault),
        sortOrder: typeof g.sortOrder === "number" ? g.sortOrder : i,
        updated_at: typeof g.updated_at === "number" ? g.updated_at : ts,
        deleted_at: typeof g.deleted_at === "number" ? g.deleted_at : null,
      }));

    const tasks: Task[] = rawTasks
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object" && typeof (t as Record<string, unknown>).title === "string"))
      .map((t, i) => ({
        id: typeof t.id === "string" ? t.id : `imp_${ts}_${i}`,
        groupId: typeof t.groupId === "string" ? t.groupId : "default",
        title: String(t.title),
        note: typeof t.note === "string" ? t.note : "",
        isCompleted: Boolean(t.isCompleted),
        isPinned: Boolean(t.isPinned),
        dueDate: typeof t.dueDate === "string" ? t.dueDate : "",
        sortOrder: typeof t.sortOrder === "number" ? t.sortOrder : i,
        createdAt: typeof t.createdAt === "number" ? t.createdAt : ts,
        updated_at: typeof t.updated_at === "number" ? t.updated_at : ts,
        deleted_at: typeof t.deleted_at === "number" ? t.deleted_at : null,
      }));

    return { ok: true, data: { groups, tasks } };
  } catch (err) {
    return { ok: false, error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}` };
  }
}

interface ImportModalProps {
  onImport: (payload: ParsedImportPayload, mode: "merge" | "replace") => void;
  onClose: () => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({ onImport, onClose }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rawText, setRawText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsed = rawText.trim() ? parseImportJson(rawText) : null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      setRawText(String(reader.result || ""));
    };
    reader.onerror = () => {
      setError("读取文件失败，请重试");
    };
    reader.readAsText(file, "utf-8");
  };

  const handleApply = (mode: "merge" | "replace") => {
    const res = parseImportJson(rawText);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onImport(res.data, mode);
  };

  const activeGroupsCount = parsed?.ok ? parsed.data.groups.filter((g) => g.deleted_at === null).length : 0;
  const activeTasksCount = parsed?.ok ? parsed.data.tasks.filter((t) => t.deleted_at === null).length : 0;

  return (
    <div
      className="fixed inset-0 z-[98] bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-2.5"
      onClick={onClose}
    >
      <div
        className="fluent-popover w-full max-w-[300px] max-h-[90%] rounded-2xl p-3.5 flex flex-col space-y-2.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <h3 className="text-[13px] font-medium">导入备份数据</h3>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 font-mono">
              JSON
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 rounded-lg flex items-center justify-center hover:bg-[var(--surface-hover)] text-[var(--text-secondary)]"
          >
            <CloseIcon />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full py-2 px-3 rounded-xl border border-dashed border-blue-500/45 bg-blue-500/[0.06] hover:bg-blue-500/12 text-[11.5px] font-medium text-blue-600 dark:text-blue-400 transition truncate"
        >
          {fileName ? `已选择：${fileName}` : "点击选择导出的 .json 或 data.json 文件"}
        </button>

        <textarea
          rows={5}
          value={rawText}
          onChange={(e) => {
            setRawText(e.target.value);
            setError(null);
          }}
          placeholder="或直接粘贴导出的 JSON 备份内容…"
          className="selectable w-full p-2 rounded-xl bg-[var(--input-bg)] border border-[var(--acrylic-divider)] font-mono text-[10.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none resize-none task-scroll"
        />

        {parsed && parsed.ok && (
          <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px]">
            已识别 {activeGroupsCount} 个分类、{activeTasksCount} 条待办任务
          </div>
        )}
        {(error || (parsed && !parsed.ok)) && (
          <div className="px-2.5 py-1.5 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 text-[11px] leading-snug">
            {error || (!parsed?.ok ? parsed?.error : "")}
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
          <button
            type="button"
            disabled={!parsed?.ok}
            onClick={() => handleApply("merge")}
            className="py-1.5 px-2.5 rounded-xl text-[11.5px] font-medium bg-blue-600 hover:bg-blue-700 text-white transition disabled:opacity-40"
          >
            智能合并导入
          </button>
          <button
            type="button"
            disabled={!parsed?.ok}
            onClick={() => handleApply("replace")}
            className="py-1.5 px-2.5 rounded-xl text-[11.5px] font-medium bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 transition disabled:opacity-40"
          >
            覆盖当前数据
          </button>
        </div>
      </div>
    </div>
  );
};
