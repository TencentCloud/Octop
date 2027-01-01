/**
 * GitChangeList — grouped change rows (staged / changes / untracked) shared
 * by the standalone git panel. Row click selects the file; actions stage,
 * unstage or discard with confirmation.
 */

import { useState } from "react";
import { Popconfirm, Tooltip, cn } from "@octop/ui";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { GitFileChange, GitStatus } from "@/api/modules/git";
import { GIT_STATUS_LETTER } from "../../Agent/Workspace/components/gitStatus";

const GIT_STATUS_TONE_CLASS: Record<string, string> = {
  M: "text-[#9a6700] dark:text-[#d29922]",
  T: "text-[#9a6700] dark:text-[#d29922]",
  A: "text-[#1a7f37] dark:text-[#3fb950]",
  D: "text-[#cf222e] dark:text-[#f85149]",
  X: "text-[#cf222e] dark:text-[#f85149]",
  R: "text-[#0969da] dark:text-[#58a6ff]",
  C: "text-[#0969da] dark:text-[#58a6ff]",
  U: "text-[#8250df] dark:text-[#a371f7]",
};

const ACTION_BTN_CLASS =
  "inline-flex size-5.5 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-muted-foreground hover:enabled:bg-accent hover:enabled:text-foreground disabled:cursor-not-allowed disabled:opacity-45";

const STATUS_KEY: Record<string, string> = {
  modified: "git.statusModified",
  added: "git.statusAdded",
  deleted: "git.statusDeleted",
  renamed: "git.statusRenamed",
  copied: "git.statusCopied",
  typechange: "git.statusTypechange",
  untracked: "git.statusUntracked",
  conflicted: "git.statusConflicted",
};

export function fileBasename(path: string): string {
  return path.split("/").filter(Boolean).pop() || path;
}

export function fileParent(path: string): string {
  const parts = path.replace(/\/+$/, "").split("/").filter(Boolean);
  parts.pop();
  return parts.join("/");
}

interface ChangeRowProps {
  change: GitFileChange;
  streaming: boolean;
  selected?: boolean;
  onSelect: (path: string, staged: boolean) => void;
  onOpenFile: (path: string) => void;
  onStage: (path: string) => void;
  onUnstage: (path: string) => void;
  onDiscard: (path: string) => void;
}

function ChangeRow({
  change,
  streaming,
  selected = false,
  onSelect,
  onOpenFile,
  onStage,
  onUnstage,
  onDiscard,
}: ChangeRowProps) {
  const { t } = useTranslation();
  const letter = GIT_STATUS_LETTER[change.status] ?? "M";
  const modifier = letter === "!" ? "X" : letter;
  const parent = fileParent(change.path);
  const showAdded = change.added != null && change.added > 0;
  const showRemoved = change.removed != null && change.removed > 0;

  return (
    <div
      className={cn(
        "group relative flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-xs hover:bg-accent @[380px]:py-1",
        selected &&
          "bg-accent before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-r before:bg-primary",
      )}
      data-testid="git-change-row"
      data-path={change.path}
      data-staged={change.staged ? "true" : "false"}
      onClick={() => onSelect(change.path, change.staged)}
    >
      <span
        className={cn(
          "w-3.5 shrink-0 self-start pt-0.5 text-center text-[11px] font-bold text-[#9a6700] dark:text-[#d29922] @[380px]:self-center @[380px]:pt-0",
          GIT_STATUS_TONE_CLASS[modifier],
        )}
        title={t(STATUS_KEY[change.status] ?? "git.statusModified")}
      >
        {letter}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 @[380px]:flex-row @[380px]:items-baseline @[380px]:gap-2">
        <span
          className={cn(
            "min-w-0 truncate font-medium text-foreground",
            parent && "@[380px]:max-w-[60%] @[380px]:shrink-0",
          )}
          title={change.path}
        >
          {fileBasename(change.path)}
          {change.orig_path ? (
            <span className="text-muted-foreground">
              {" "}
              ← {fileBasename(change.orig_path)}
            </span>
          ) : null}
        </span>
        {parent && (
          <span
            className="min-w-0 truncate text-[11px] leading-tight text-muted-foreground/80 @[380px]:flex-1"
            title={parent}
          >
            {parent}
          </span>
        )}
      </span>
      {(showAdded || showRemoved) && (
        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums transition-opacity duration-120 group-focus-within:opacity-0 group-hover:opacity-0">
          {showAdded && (
            <span className="text-[#1a7f37] dark:text-[#3fb950]">
              +{change.added}
            </span>
          )}
          {showRemoved && (
            <span className="text-[#cf222e] dark:text-[#f85149]">
              −{change.removed}
            </span>
          )}
        </span>
      )}
      <span className="pointer-events-none absolute top-1/2 right-1.5 z-2 inline-flex -translate-y-1/2 items-center gap-0.5 rounded-md border border-border/70 bg-background/95 p-0.5 opacity-0 shadow-xs backdrop-blur-xs transition-opacity duration-120 ease-linear group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
        <Tooltip title={t("git.open", "打开")}>
          <button
            type="button"
            className={ACTION_BTN_CLASS}
            aria-label={t("git.open", "打开")}
            onClick={(e) => {
              e.stopPropagation();
              onOpenFile(change.path);
            }}
          >
            <ExternalLink size={12} strokeWidth={2} />
          </button>
        </Tooltip>
        {change.staged ? (
          <Tooltip title={t("git.unstage", "取消暂存")}>
            <button
              type="button"
              className={ACTION_BTN_CLASS}
              disabled={streaming}
              aria-label={t("git.unstage", "取消暂存")}
              onClick={(e) => {
                e.stopPropagation();
                onUnstage(change.path);
              }}
            >
              <RotateCcw size={12} strokeWidth={2} />
            </button>
          </Tooltip>
        ) : (
          <Tooltip title={t("git.stage", "暂存")}>
            <button
              type="button"
              className={ACTION_BTN_CLASS}
              disabled={streaming}
              aria-label={t("git.stage", "暂存")}
              onClick={(e) => {
                e.stopPropagation();
                onStage(change.path);
              }}
            >
              <Plus size={12} strokeWidth={2} />
            </button>
          </Tooltip>
        )}
        {!change.staged && (
          <Popconfirm
            title={t("git.discardConfirmTitle", "放弃更改？")}
            description={t("git.discardConfirmBody", {
              defaultValue:
                "将丢失该文件的未提交更改（未跟踪文件会被删除），不可恢复。",
            })}
            okText={t("git.discard", "放弃")}
            cancelText={t("common.cancel", "取消")}
            okButtonProps={{ danger: true }}
            disabled={streaming}
            onConfirm={() => onDiscard(change.path)}
          >
            <Tooltip
              title={
                streaming
                  ? t("git.writeDisabledWhileStreaming")
                  : t("git.discard")
              }
            >
              <button
                type="button"
                className={ACTION_BTN_CLASS}
                disabled={streaming}
                aria-label={t("git.discard", "放弃更改")}
                onClick={(e) => e.stopPropagation()}
              >
                <Undo2 size={12} strokeWidth={2} />
              </button>
            </Tooltip>
          </Popconfirm>
        )}
      </span>
    </div>
  );
}

export interface GitChangeListProps {
  status: GitStatus;
  streaming?: boolean;
  selectedPath?: string | null;
  selectedStaged?: boolean;
  onSelect: (path: string, staged: boolean) => void;
  onOpenFile: (path: string) => void;
  onStage: (path: string) => void;
  onUnstage: (path: string) => void;
  onDiscard: (path: string) => void;
}

export default function GitChangeList({
  status,
  streaming = false,
  selectedPath = null,
  selectedStaged = false,
  onSelect,
  onOpenFile,
  onStage,
  onUnstage,
  onDiscard,
}: GitChangeListProps) {
  const { t } = useTranslation();
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );

  const files = status.files;
  const stagedFiles = files.filter((f) => f.staged);
  const unstagedFiles = files.filter(
    (f) => !f.staged && f.status !== "untracked",
  );
  const untrackedFiles = files.filter(
    (f) => !f.staged && f.status === "untracked",
  );

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const groups = [
    {
      key: "staged",
      title: t("git.stagedGroup", { count: stagedFiles.length }),
      rows: stagedFiles,
    },
    {
      key: "changes",
      title: t("git.changesGroup", { count: unstagedFiles.length }),
      rows: unstagedFiles,
    },
    {
      key: "untracked",
      title: t("git.untrackedGroup", { count: untrackedFiles.length }),
      rows: untrackedFiles,
    },
  ].filter((g) => g.rows.length > 0);

  if (!files.length) {
    return (
      <div
        className="p-2.5 text-xs text-muted-foreground"
        data-testid="git-empty"
      >
        {t("git.noChanges", "没有未提交的更改")}
      </div>
    );
  }

  return (
    <div className="@container" data-testid="git-change-list">
      {groups.map((group, index) => {
        const collapsed = collapsedGroups.has(group.key);
        return (
          <div key={group.key}>
            <button
              type="button"
              className={cn(
                "sticky top-0 z-1 flex w-full cursor-pointer items-center gap-1.5 border-0 border-b border-border/50 bg-background/95 px-2.5 py-1.5 text-left font-[inherit] text-[11px] font-semibold tracking-[0.03em] text-muted-foreground backdrop-blur-xs hover:text-foreground",
                index > 0 && "border-t border-t-border/60",
              )}
              aria-expanded={!collapsed}
              data-testid={`git-group-toggle-${group.key}`}
              onClick={() => toggleGroup(group.key)}
            >
              {collapsed ? (
                <ChevronRight size={12} strokeWidth={2} aria-hidden />
              ) : (
                <ChevronDown size={12} strokeWidth={2} aria-hidden />
              )}
              <span>{group.title}</span>
            </button>
            {!collapsed &&
              group.rows.map((change) => (
                <ChangeRow
                  key={`${change.staged ? "s" : "w"}:${change.path}`}
                  change={change}
                  streaming={streaming}
                  selected={
                    change.path === selectedPath &&
                    change.staged === selectedStaged
                  }
                  onSelect={onSelect}
                  onOpenFile={onOpenFile}
                  onStage={onStage}
                  onUnstage={onUnstage}
                  onDiscard={onDiscard}
                />
              ))}
          </div>
        );
      })}
    </div>
  );
}
