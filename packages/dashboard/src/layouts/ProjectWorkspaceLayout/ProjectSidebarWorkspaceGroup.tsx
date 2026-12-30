import {
  Badge,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Folder,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import { ProjectSidebarRevealButton } from "./ProjectSidebarRevealButton";
import { ProjectSidebarThreadRow } from "./ProjectSidebarThreadRow";

interface ProjectSidebarWorkspaceGroupProps {
  workspace: WorkspaceTreeItem;
  threads: WorkspaceThreadItem[];
  isExpanded: boolean;
  active: boolean;
  suffix: string;
  prevSamePin: boolean;
  nextSamePin: boolean;
  defaultExpert: string | null;
  activeThreadId: string | null;
  agentNameById: Map<string, string>;
  revealCollapsible?: boolean;
  revealExpanded?: boolean;
  revealHiddenCount?: number;
  onToggleReveal?: () => void;
  onToggleExpand: (workspaceId: string) => void;
  onEditWorkspace: (workspace: WorkspaceTreeItem) => void;
  onRemoveWorkspace: (workspace: WorkspaceTreeItem) => void;
  onTogglePinWorkspace: (workspace: WorkspaceTreeItem) => void;
  onMoveWorkspaceOrder?: (
    workspaceId: string,
    direction: "up" | "down",
  ) => void;
  onNewChatInWorkspace: (workspace: WorkspaceTreeItem) => void;
  onOpenWorkspaceFiles: (workspace: WorkspaceTreeItem) => void;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onRenameThread?: (thread: WorkspaceThreadItem, title: string) => void;
  onPinThread?: (thread: WorkspaceThreadItem, pinned: boolean) => void;
  onDeleteThread?: (thread: WorkspaceThreadItem) => void;
}

export function ProjectSidebarWorkspaceGroup({
  workspace: ws,
  threads,
  isExpanded,
  active,
  suffix,
  prevSamePin,
  nextSamePin,
  defaultExpert,
  activeThreadId,
  agentNameById,
  revealCollapsible = false,
  revealExpanded = false,
  revealHiddenCount = 0,
  onToggleReveal,
  onToggleExpand,
  onEditWorkspace,
  onRemoveWorkspace,
  onTogglePinWorkspace,
  onMoveWorkspaceOrder,
  onNewChatInWorkspace,
  onOpenWorkspaceFiles,
  onSelectThread,
  onRenameThread,
  onPinThread,
  onDeleteThread,
}: ProjectSidebarWorkspaceGroupProps) {
  const { t } = useTranslation();
  const missing = ws.path_status === "missing_dir";
  const runningCount = ws.threads.filter((th) => th.turn_active).length;
  const awaitingCount = ws.threads.filter(
    (th) => !th.turn_active && th.awaiting_user,
  ).length;
  // Collapsed folders still surface live activity (WorkBuddy / DSH style),
  // so a running task is never hidden behind a closed group.
  const collapsedIndicator = isExpanded ? null : runningCount > 0 ? (
    <span
      className="inline-flex items-center gap-1 text-[11px] text-primary tabular-nums"
      title={t("project.sidebar.runningCount", "{{count}} 个对话运行中", {
        count: runningCount,
      })}
    >
      <Loader2 className="size-3 animate-spin" aria-hidden />
      {runningCount > 1 ? runningCount : null}
    </span>
  ) : awaitingCount > 0 ? (
    <span
      className="inline-flex items-center gap-1 text-[11px] text-amber-600 tabular-nums dark:text-amber-400"
      title={t("project.sidebar.awaitingCount", "{{count}} 个对话等待确认", {
        count: awaitingCount,
      })}
    >
      <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
      {awaitingCount}
    </span>
  ) : ws.threads.length > 0 ? (
    <span className="text-[11px] text-muted-foreground/60 tabular-nums">
      {ws.threads.length}
    </span>
  ) : null;

  return (
    <Collapsible
      open={isExpanded}
      onOpenChange={() => onToggleExpand(ws.workspace_id)}
      data-testid={`workspace-group-${ws.workspace_id}`}
      className="rounded-md"
    >
      <div
        className={cn(
          "group/ws relative flex h-8 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[13px] transition-colors",
          active && !activeThreadId
            ? "bg-sidebar-accent/55 text-foreground"
            : "text-sidebar-foreground/90 hover:bg-sidebar-accent/45 hover:text-foreground",
          missing && "opacity-70",
        )}
      >
        <CollapsibleTrigger
          type="button"
          title={
            missing
              ? `${ws.path} (${t("project.sidebar.missingDir", "目录不存在")})`
              : ws.path
          }
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left after:absolute after:inset-0 after:rounded-md after:content-['']"
        >
          {missing ? (
            <AlertTriangle
              className="size-4 shrink-0 text-amber-500"
              aria-hidden
            />
          ) : isExpanded ? (
            <FolderOpen
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
          ) : (
            <Folder
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
          )}
          <span className="truncate font-medium">{ws.title}</span>
          {suffix && (
            <span className="shrink-0 truncate text-[11px] text-muted-foreground">
              {suffix}
            </span>
          )}
          {ws.pinned && (
            <Pin
              className="size-3 shrink-0 text-muted-foreground/70"
              aria-hidden
            />
          )}
        </CollapsibleTrigger>

        {missing && (
          <Badge
            variant="outline"
            className="pointer-events-none h-4 shrink-0 border-amber-500/40 px-1 text-[10px] text-amber-600 dark:text-amber-400"
          >
            {t("project.sidebar.missingDir", "目录不存在")}
          </Badge>
        )}

        {collapsedIndicator && (
          <span className="pointer-events-none flex h-6 shrink-0 items-center pr-1 group-hover/ws:hidden group-has-focus-visible/ws:hidden group-has-data-popup-open/ws:hidden">
            {collapsedIndicator}
          </span>
        )}

        <div className="pointer-events-none relative z-1 hidden h-6 shrink-0 items-center gap-0.5 group-hover/ws:flex group-has-focus-visible/ws:flex group-has-data-popup-open/ws:flex">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  disabled={missing}
                  onClick={() => onNewChatInWorkspace(ws)}
                  aria-label={`${t("project.sidebar.newChat", "新建对话")} - ${ws.title}`}
                  className="pointer-events-auto inline-flex size-5.5 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus className="size-3.5" />
                </button>
              }
            />
            <TooltipContent side="top">
              {missing
                ? t(
                    "project.sidebar.missingDirNewChatHint",
                    "目录不存在，无法新建对话",
                  )
                : t("project.sidebar.newChat", "新建对话")}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  disabled={missing}
                  onClick={() => onOpenWorkspaceFiles(ws)}
                  aria-label={`${t("project.sidebar.openFiles", "查看文件")} - ${ws.title}`}
                  className="pointer-events-auto inline-flex size-5.5 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <FolderOpen className="size-3.5" />
                </button>
              }
            />
            <TooltipContent side="top">
              {missing
                ? t(
                    "project.sidebar.missingDirFilesHint",
                    "目录不存在，无法浏览文件",
                  )
                : t("project.sidebar.openFiles", "查看文件")}
            </TooltipContent>
          </Tooltip>

          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={`${t("common.more", "更多")} - ${ws.title}`}
                  className="pointer-events-auto inline-flex size-5.5 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                >
                  <MoreHorizontal className="size-3.5" />
                </button>
              }
            />
            <MenuContent align="end" className="w-48">
              {defaultExpert && (
                <>
                  <div className="truncate px-2 py-1 text-[11px] text-muted-foreground">
                    {t("project.sidebar.defaultExpert", "默认专家")}:{" "}
                    {defaultExpert}
                  </div>
                  <MenuSeparator />
                </>
              )}
              <MenuItem onClick={() => onEditWorkspace(ws)}>
                <Pencil className="mr-2 size-3.5" />
                {t("project.sidebar.editWorkspace", "编辑项目")}
              </MenuItem>
              <MenuItem onClick={() => onTogglePinWorkspace(ws)}>
                {ws.pinned ? (
                  <>
                    <PinOff className="mr-2 size-3.5" />
                    {t("project.sidebar.unpin", "取消置顶")}
                  </>
                ) : (
                  <>
                    <Pin className="mr-2 size-3.5" />
                    {t("project.sidebar.pin", "置顶")}
                  </>
                )}
              </MenuItem>
              {onMoveWorkspaceOrder && prevSamePin && (
                <MenuItem
                  onClick={() => onMoveWorkspaceOrder(ws.workspace_id, "up")}
                >
                  <ArrowUp className="mr-2 size-3.5" />
                  {t("project.sidebar.moveUp", "上移")}
                </MenuItem>
              )}
              {onMoveWorkspaceOrder && nextSamePin && (
                <MenuItem
                  onClick={() => onMoveWorkspaceOrder(ws.workspace_id, "down")}
                >
                  <ArrowDown className="mr-2 size-3.5" />
                  {t("project.sidebar.moveDown", "下移")}
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => onRemoveWorkspace(ws)}
              >
                <Trash2 className="mr-2 size-3.5" />
                {t("project.sidebar.remove", "移出列表")}
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>

      <CollapsibleContent>
        <div className="space-y-0.5 pt-0.5 pl-4">
          {threads.length === 0 ? (
            <button
              type="button"
              disabled={missing}
              onClick={() => onNewChatInWorkspace(ws)}
              className="w-full cursor-pointer rounded-lg border-0 bg-transparent px-2 py-1 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              {missing
                ? t("project.sidebar.missingDirEmpty", "目录不存在，请重新绑定")
                : t("project.sidebar.startFirstChat", "+ 新建对话")}
            </button>
          ) : (
            <>
              {threads.map((thread) => (
                <ProjectSidebarThreadRow
                  key={thread.thread_id}
                  thread={thread}
                  active={activeThreadId === thread.thread_id}
                  locationLabel={thread.cwd || ws.path}
                  expertName={
                    agentNameById.get(thread.agent_id) || thread.agent_id
                  }
                  onSelectThread={onSelectThread}
                  onRenameThread={onRenameThread}
                  onPinThread={onPinThread}
                  onDeleteThread={onDeleteThread}
                />
              ))}
              {revealCollapsible && onToggleReveal && (
                <ProjectSidebarRevealButton
                  expanded={revealExpanded}
                  hiddenCount={revealHiddenCount}
                  onToggle={onToggleReveal}
                  testId={`workspace-reveal-${ws.workspace_id}`}
                />
              )}
            </>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
