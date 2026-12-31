import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
  useCommittedRef,
} from "@octop/ui";
import {
  Archive,
  ArchiveRestore,
  Folder,
  Loader2,
  MessageSquare,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  octopThreadsApi,
  type ArchivedThreadItem,
  type ArchivedThreadScope,
} from "../../api/modules/octopThreads";
import {
  isProjectRuntimeId,
  type WorkspaceThreadItem,
  type WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { deleteConversation } from "../../pages/Chat/utils/deleteConversation";
import { apiErrorMessage } from "../../utils/apiError";
import { message as antMessage } from "../../utils/message";
import { notifyWorkspacesChanged } from "./projectStore";
import { formatCompactRelativeAge } from "./relativeAge";

const PAGE_SIZE = 30;

interface ProjectArchivedThreadsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: WorkspaceTreeItem[];
  agentNameById: Map<string, string>;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onDeletedThread?: (threadId: string) => void;
}

const SCOPE_OPTIONS: Array<{
  value: ArchivedThreadScope;
  labelKey: string;
  defaultLabel: string;
}> = [
  { value: "all", labelKey: "project.archive.scopeAll", defaultLabel: "全部" },
  {
    value: "bot",
    labelKey: "project.archive.scopeBots",
    defaultLabel: "专家",
  },
  {
    value: "workspace",
    labelKey: "project.archive.scopeProjects",
    defaultLabel: "项目",
  },
  {
    value: "ungrouped",
    labelKey: "project.archive.scopeUngrouped",
    defaultLabel: "无项目",
  },
];

export function ProjectArchivedThreadsDialog({
  open,
  onOpenChange,
  workspaces,
  agentNameById,
  onSelectThread,
  onDeletedThread,
}: ProjectArchivedThreadsDialogProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const [scope, setScope] = useState<ArchivedThreadScope>("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [items, setItems] = useState<ArchivedThreadItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqSeqRef = useRef(0);
  const tRef = useCommittedRef(t);

  const workspaceTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const ws of workspaces) {
      map.set(ws.workspace_id, ws.title);
    }
    return map;
  }, [workspaces]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  const fetchPage = useCallback(
    async (opts: { offset: number; append: boolean }) => {
      const seq = ++reqSeqRef.current;
      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      const q = debouncedQuery || undefined;
      try {
        const res = await octopThreadsApi.listArchived({
          scope,
          q,
          limit: PAGE_SIZE,
          offset: opts.offset,
        });
        if (seq !== reqSeqRef.current) return;
        setItems((prev) => (opts.append ? [...prev, ...res.items] : res.items));
        setTotal(res.total);
        setHasMore(res.has_more);
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        setError(
          apiErrorMessage(
            err,
            tRef.current("project.archive.loadFailed", "加载已归档对话失败"),
            tRef.current,
          ),
        );
      }
      if (seq === reqSeqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [debouncedQuery, scope, tRef],
  );

  useEffect(() => {
    if (!open) return;
    void fetchPage({ offset: 0, append: false });
  }, [fetchPage, open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setQuery("");
      setDebouncedQuery("");
      setScope("all");
      setError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleRestore = async (item: ArchivedThreadItem) => {
    setBusyId(item.thread_id);
    try {
      await octopThreadsApi.patch(item.agent_id, item.thread_id, {
        archived: false,
      });
      setItems((prev) =>
        prev.filter((row) => row.thread_id !== item.thread_id),
      );
      setTotal((prev) => Math.max(0, prev - 1));
      antMessage.success(t("project.archive.restored", "已取消归档"));
      notifyWorkspacesChanged();
    } catch (err) {
      antMessage.error(
        apiErrorMessage(
          err,
          t("project.archive.restoreFailed", "取消归档失败"),
          t,
        ),
      );
    }
    setBusyId((curr) => (curr === item.thread_id ? null : curr));
  };

  const handleDelete = async (item: ArchivedThreadItem) => {
    setBusyId(item.thread_id);
    let deleted: boolean | null = false;
    try {
      deleted = await deleteConversation(
        item.agent_id,
        item.thread_id,
        false,
        t,
      );
    } catch (err) {
      setBusyId((curr) => (curr === item.thread_id ? null : curr));
      throw err;
    }
    if (deleted) {
      setItems((prev) =>
        prev.filter((row) => row.thread_id !== item.thread_id),
      );
      setTotal((prev) => Math.max(0, prev - 1));
      onDeletedThread?.(item.thread_id);
      notifyWorkspacesChanged();
    }
    setBusyId((curr) => (curr === item.thread_id ? null : curr));
  };

  const resolveScopeMeta = (item: ArchivedThreadItem) => {
    if (item.workspace_id && workspaceTitleById.has(item.workspace_id)) {
      return {
        label: workspaceTitleById.get(item.workspace_id)!,
        kind: "workspace" as const,
      };
    }
    if (!isProjectRuntimeId(item.agent_id)) {
      return {
        label: agentNameById.get(item.agent_id) || item.agent_id,
        kind: "bot" as const,
      };
    }
    return {
      label: t("project.sidebar.ungroupedTitle", "无项目"),
      kind: "ungrouped" as const,
    };
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        data-testid="project-archived-dialog"
        className="flex max-h-[min(80vh,640px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-145"
      >
        <DialogHeader className="shrink-0 border-b border-border/60 px-4 py-3.5 pr-10">
          <DialogTitle className="flex items-center gap-2 text-sm font-medium">
            <Archive className="size-4 text-muted-foreground" aria-hidden />
            <span>{t("project.archive.title", "已归档对话")}</span>
            {total > 0 && (
              <Badge
                variant="secondary"
                className="h-4.5 px-1.5 text-[10px] tabular-nums"
              >
                {total}
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>

        <div className="shrink-0 space-y-2.5 border-b border-border/50 px-4 py-3">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(
                "project.archive.searchPlaceholder",
                "搜索已归档对话…",
              )}
              className="h-8 pl-8 text-[13px]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {SCOPE_OPTIONS.map((opt) => {
              const active = scope === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setScope(opt.value)}
                  className={cn(
                    "h-6.5 cursor-pointer rounded-md border-0 px-2.5 text-xs transition-colors",
                    active
                      ? "bg-accent font-medium text-accent-foreground"
                      : "bg-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                  )}
                >
                  {t(opt.labelKey, opt.defaultLabel)}
                </button>
              );
            })}
          </div>
        </div>

        <TooltipProvider delay={200}>
          <div className="scroll-fade-y min-h-48 flex-1 overflow-y-auto p-2">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                <span>{t("common.loading", "加载中…")}</span>
              </div>
            ) : error ? (
              <div className="space-y-2 py-10 text-center text-xs text-destructive">
                <div>{error}</div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void fetchPage({ offset: 0, append: false })}
                >
                  {t("common.retry", "重试")}
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div
                data-testid="project-archived-empty"
                className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-muted-foreground"
              >
                <Archive className="size-6 opacity-40" aria-hidden />
                <span>{t("project.archive.empty", "暂无已归档对话")}</span>
              </div>
            ) : (
              <div className="space-y-0.5">
                {items.map((item) => {
                  const title =
                    formatThreadTitle(item.title) ||
                    t("chat.newChat", "新对话");
                  const meta = resolveScopeMeta(item);
                  const ageLabel = formatCompactRelativeAge(
                    item.archived_at ?? item.last_active,
                    t,
                    timeZone,
                  );
                  const busy = busyId === item.thread_id;
                  const MetaIcon =
                    meta.kind === "workspace"
                      ? Folder
                      : meta.kind === "bot"
                        ? Sparkles
                        : MessageSquare;

                  return (
                    <div
                      key={item.thread_id}
                      data-testid={`archived-row-${item.thread_id}`}
                      className="group/archived flex items-center gap-2 rounded-lg px-2.5 py-2 transition-colors hover:bg-accent/60"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectThread(item);
                          handleOpenChange(false);
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 border-0 bg-transparent p-0 text-left"
                      >
                        <span className="w-full truncate text-[13px] font-medium text-foreground">
                          {title}
                        </span>
                        <span className="flex max-w-full items-center gap-1.5 text-[11px] text-muted-foreground">
                          <MetaIcon className="size-3 shrink-0" aria-hidden />
                          <span className="truncate">{meta.label}</span>
                          {ageLabel && (
                            <>
                              <span aria-hidden>·</span>
                              <span className="shrink-0 tabular-nums">
                                {ageLabel}
                              </span>
                            </>
                          )}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                disabled={busy}
                                aria-label={t(
                                  "project.archive.restore",
                                  "取消归档",
                                )}
                                onClick={() => void handleRestore(item)}
                                className="size-7 text-muted-foreground hover:text-foreground"
                              >
                                {busy ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                  <ArchiveRestore className="size-3.5" />
                                )}
                              </Button>
                            }
                          />
                          <TooltipContent side="top">
                            {t("project.archive.restore", "取消归档")}
                          </TooltipContent>
                        </Tooltip>

                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                disabled={busy}
                                aria-label={t("common.delete", "删除")}
                                onClick={() => void handleDelete(item)}
                                className="size-7 text-muted-foreground hover:text-destructive"
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            }
                          />
                          <TooltipContent side="top">
                            {t("common.delete", "删除")}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </div>
                  );
                })}

                {hasMore && (
                  <div className="pt-2 pb-1 text-center">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={loadingMore}
                      onClick={() =>
                        void fetchPage({
                          offset: items.length,
                          append: true,
                        })
                      }
                      className="h-7 text-xs text-muted-foreground"
                    >
                      {loadingMore && (
                        <Loader2 className="mr-1.5 size-3 animate-spin" />
                      )}
                      {t("project.archive.loadMore", "加载更多")}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  );
}
