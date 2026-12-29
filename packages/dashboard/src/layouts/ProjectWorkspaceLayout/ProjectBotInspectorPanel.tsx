import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input, Tooltip, cn } from "@octop/ui";
import {
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock,
  FileText,
  Folder,
  FolderOpen,
  Lightbulb,
  PanelRight,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import type { OctopAgent } from "@/context/AgentContext";
import type { WorkspaceThreadItem } from "@/api/modules/workspaces";
import type { OctopCronRow } from "@/api/types/cronjob";
import { octopCronApi } from "@/api/modules/cronjob";
import {
  isAtomDeprecated,
  memoryDashboardApi,
  type AtomItem,
} from "@/api/modules/memoryDashboard";
import { listWorkspaceTree } from "@/pages/Agent/Workspace/components/workspaceDrawerApi";
import type { FileInfo } from "@/pages/Agent/Workspace/components/workspaceDrawerModel";
import { ExpertIcon } from "@/components/iconForName";
import { formatThreadTitle } from "@/pages/Chat/utils/threadTitle";
import {
  DESKTOP_DRAG_REGION_CLASS,
  DESKTOP_NO_DRAG_CLASS,
  chromeEndPadValue,
} from "@/utils/desktopChrome";

type BotInspectorTab = "tasks" | "memory" | "files";

interface ProjectBotInspectorPanelProps {
  agent: OctopAgent;
  threads: WorkspaceThreadItem[];
  isStreaming?: boolean;
  isMobile?: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onSelectThread?: (thread: WorkspaceThreadItem) => void;
  onOpenFile?: (path: string) => void;
  onOpenWorkspace?: () => void;
  onOpenTrajectory?: () => void;
  onNavigate?: (path: string) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function entryName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

function isTodayTimestamp(ts: number | null | undefined): boolean {
  if (!ts) return false;
  const ms = ts < 1_000_000_000_000 ? ts * 1000 : ts;
  const now = new Date();
  const target = new Date(ms);
  return (
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate()
  );
}

export function ProjectBotInspectorPanel({
  agent,
  threads,
  isStreaming = false,
  isMobile = false,
  onClose,
  onOpenSettings,
  onSelectThread,
  onOpenFile,
  onOpenWorkspace,
  onOpenTrajectory,
  onNavigate,
}: ProjectBotInspectorPanelProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<BotInspectorTab>("tasks");

  // Tasks tab state
  const [cronJobs, setCronJobs] = useState<OctopCronRow[]>([]);
  const [cronLoadedFor, setCronLoadedFor] = useState<string | null>(null);

  // Memory tab state
  const [memoryQuery, setMemoryQuery] = useState("");
  const [atoms, setAtoms] = useState<AtomItem[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [addingMemory, setAddingMemory] = useState(false);
  const [newMemoryText, setNewMemoryText] = useState("");
  const [savingMemory, setSavingMemory] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  // Files tab state
  const [fileQuery, setFileQuery] = useState("");
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);

  const agentId = agent.agent_id;

  useEffect(() => {
    let cancelled = false;
    async function loadCron() {
      let rows: OctopCronRow[] = [];
      try {
        rows = await octopCronApi.list(agentId);
      } catch {
        rows = [];
      }
      if (!cancelled) {
        setCronJobs(Array.isArray(rows) ? rows : []);
        setCronLoadedFor(agentId);
      }
    }
    void loadCron();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  useEffect(() => {
    if (tab !== "memory") return;
    let cancelled = false;
    const trimmed = memoryQuery.trim();
    const queryParam = trimmed.length > 0 ? trimmed : undefined;
    async function loadMemory() {
      setMemoryLoading(true);
      let items: AtomItem[] = [];
      try {
        const res = await memoryDashboardApi.listAtoms(agentId, {
          limit: 30,
          query: queryParam,
        });
        items = res.items;
      } catch {
        items = [];
      }
      if (!cancelled) {
        setAtoms(
          Array.isArray(items)
            ? items.filter((item) => !isAtomDeprecated(item))
            : [],
        );
        setMemoryLoading(false);
      }
    }
    void loadMemory();
    return () => {
      cancelled = true;
    };
  }, [agentId, memoryQuery, tab]);

  useEffect(() => {
    if (tab !== "files") return;
    let cancelled = false;
    async function loadFiles() {
      setFilesLoading(true);
      let list: FileInfo[] = [];
      try {
        const res = await listWorkspaceTree(
          { agentId, projectWorkspaceId: null },
          "",
        );
        list = res;
      } catch {
        list = [];
      }
      if (!cancelled) {
        setFiles(Array.isArray(list) ? list : []);
        setFilesLoading(false);
      }
    }
    void loadFiles();
    return () => {
      cancelled = true;
    };
  }, [agentId, tab]);

  const activeThreads = useMemo(
    () => threads.filter((th) => th.turn_active || th.awaiting_user),
    [threads],
  );
  const enabledCrons = useMemo(
    () => cronJobs.filter((job) => job.enabled),
    [cronJobs],
  );
  const isBusy = isStreaming || threads.some((th) => th.turn_active);
  const statusLabel = isBusy
    ? t("project.bot.statusWorking", "工作中")
    : agent.state === "running"
      ? t("project.bot.statusIdle", "空闲")
      : t("project.bot.statusStopped", "未运行");
  const statusDotClass = isBusy
    ? "bg-amber-500 animate-pulse"
    : agent.state === "running"
      ? "bg-emerald-500"
      : "bg-zinc-500";

  const todayCount = useMemo(() => {
    const todayThreads = threads.filter((th) =>
      isTodayTimestamp(th.last_active),
    ).length;
    const todayCrons = cronJobs.filter((job) =>
      isTodayTimestamp(job.last_run_at),
    ).length;
    return todayThreads + todayCrons;
  }, [cronJobs, threads]);

  const runningCount = activeThreads.length + (isStreaming ? 1 : 0);

  const filteredFiles = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    if (!q) return files;
    return files.filter((item) =>
      entryName(item.path).toLowerCase().includes(q),
    );
  }, [fileQuery, files]);

  const fileCount = files.filter((item) => !item.is_dir).length;
  const totalBytes = files.reduce(
    (sum, item) => sum + (item.is_dir ? 0 : (item.size ?? 0)),
    0,
  );

  const handleSaveMemory = async (e: FormEvent) => {
    e.preventDefault();
    const assertion = newMemoryText.trim();
    if (!assertion || savingMemory) return;
    setSavingMemory(true);
    setMemoryError(null);
    let created: AtomItem | null = null;
    let failed = false;
    try {
      const res = await memoryDashboardApi.createAtom(agentId, {
        assertion,
        kind: "Preference",
      });
      created = res.atom;
    } catch {
      failed = true;
    }
    setSavingMemory(false);
    if (failed) {
      setMemoryError(t("project.bot.memorySaveError", "保存失败，请稍后重试"));
      return;
    }
    if (created) {
      setAtoms((prev) => [created, ...prev]);
    }
    setNewMemoryText("");
    setAddingMemory(false);
  };

  const hasTasks = activeThreads.length > 0 || enabledCrons.length > 0;

  return (
    <div
      data-testid="project-bot-inspector"
      className="flex h-full min-h-0 w-full flex-col bg-transparent"
    >
      <div
        className={cn(
          "flex h-11 shrink-0 items-center justify-end gap-0.5 px-1",
          !isMobile && DESKTOP_DRAG_REGION_CLASS,
        )}
        style={
          !isMobile ? { paddingInlineEnd: chromeEndPadValue(4) } : undefined
        }
      >
        <div
          className={cn(
            "flex shrink-0 items-center gap-0.5",
            !isMobile && DESKTOP_NO_DRAG_CLASS,
          )}
        >
          <Tooltip title={t("project.bot.settings", "设置")}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onOpenSettings}
              aria-label={t("project.bot.settings", "设置")}
              className="size-7 rounded-md text-muted-foreground hover:text-foreground"
            >
              <Settings className="size-3.75" />
            </Button>
          </Tooltip>
          <Tooltip title={t("chat.closeSidePanel", "收起侧栏")}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label={t("chat.closeSidePanel", "收起侧栏")}
              className="size-7 rounded-md text-muted-foreground hover:text-foreground"
            >
              <PanelRight className="size-3.75" />
            </Button>
          </Tooltip>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/45 bg-background dark:border-white/6">
        <div className="shrink-0 px-4 pt-6 pb-4 text-center">
          <div className="mx-auto flex size-16 items-center justify-center overflow-hidden rounded-2xl bg-muted/60 ring-1 ring-border/35 dark:bg-white/6 dark:ring-white/6">
            <ExpertIcon
              iconUrl={agent.icon_url}
              iconName={agent.icon_name}
              size={38}
            />
          </div>
          <h2 className="m-0 mt-3 truncate text-[15px] font-semibold text-foreground">
            {agent.name}
          </h2>
          <div className="mt-1 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
            <span
              className={cn("size-1.5 shrink-0 rounded-full", statusDotClass)}
              aria-hidden
            />
            <span>{statusLabel}</span>
            <span aria-hidden>·</span>
            <span className="truncate font-mono">@{agent.agent_id}</span>
          </div>
        </div>

        <div
          role="tablist"
          aria-label={agent.name}
          className="mx-4 mb-3 grid shrink-0 grid-cols-3 rounded-lg border border-border/40 bg-muted/40 p-0.5 dark:border-white/6 dark:bg-white/4"
        >
          {(
            [
              {
                key: "tasks" as const,
                label: t("project.bot.tabTasks", "任务"),
                icon: ClipboardList,
              },
              {
                key: "memory" as const,
                label: t("project.bot.tabMemory", "记忆"),
                icon: Lightbulb,
              },
              {
                key: "files" as const,
                label: t("project.bot.tabFiles", "文件"),
                icon: Folder,
              },
            ] as const
          ).map(({ key, label, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(key)}
                className={cn(
                  "flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md border-0 text-xs transition-colors",
                  active
                    ? "bg-background font-medium text-foreground shadow-xs dark:bg-white/10"
                    : "bg-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {tab === "tasks" && (
            <div className="space-y-2.5">
              {hasTasks ? (
                <>
                  {activeThreads.map((th) => (
                    <button
                      key={th.thread_id}
                      type="button"
                      onClick={() => onSelectThread?.(th)}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-border/40 bg-muted/25 px-3 py-2 text-left text-xs transition-colors hover:bg-accent/60 dark:border-white/5 dark:bg-white/3"
                    >
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          th.turn_active
                            ? "animate-pulse bg-primary"
                            : "bg-amber-500",
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                        {formatThreadTitle(th.title) ||
                          t("chat.newChat", "新对话")}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {th.turn_active
                          ? t("project.bot.running", "进行中")
                          : t("project.bot.awaiting", "待确认")}
                      </span>
                    </button>
                  ))}
                  {enabledCrons.map((job) => (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => onNavigate?.("/cron")}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-border/40 bg-muted/25 px-3 py-2 text-left text-xs transition-colors hover:bg-accent/60 dark:border-white/5 dark:bg-white/3"
                    >
                      <Clock
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate text-foreground">
                        {job.name || job.prompt}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {job.trigger}
                      </span>
                    </button>
                  ))}
                </>
              ) : (
                <div className="rounded-xl border border-border/40 bg-muted/30 px-4 py-7 text-center dark:border-white/5 dark:bg-white/3">
                  <CheckCircle2
                    className="mx-auto size-5 text-emerald-500"
                    aria-hidden
                  />
                  <div className="mt-2.5 text-[13px] font-medium text-foreground">
                    {cronLoadedFor === agentId
                      ? t(
                          "project.bot.noTasksTitle",
                          "没有等你的事，也没有在做的活",
                        )
                      : t("common.loading", "加载中…")}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {t(
                      "project.bot.noTasksHint",
                      "在对话里给 {{name}} 派活，或由定时任务自动触发。",
                      { name: agent.name },
                    )}
                  </p>
                </div>
              )}
            </div>
          )}

          {tab === "memory" && (
            <div className="space-y-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={memoryQuery}
                  onChange={(e) => setMemoryQuery(e.target.value)}
                  placeholder={t(
                    "project.bot.searchMemory",
                    "搜 {{name}} 的记忆",
                    {
                      name: agent.name,
                    },
                  )}
                  className="h-8 border-border/45 bg-muted/35 pl-8 text-xs focus-visible:border-border/60 focus-visible:ring-0 dark:border-white/6 dark:bg-white/4 dark:focus-visible:border-white/10"
                />
              </div>

              {addingMemory && (
                <form
                  onSubmit={(e) => void handleSaveMemory(e)}
                  className="space-y-2 rounded-xl border border-border/45 bg-muted/25 p-3 dark:border-white/6 dark:bg-white/3"
                >
                  <Input
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    placeholder={t(
                      "project.bot.memoryPlaceholder",
                      "写下一条偏好或约定…",
                    )}
                    autoFocus
                    className="h-8 text-xs"
                  />
                  {memoryError && (
                    <div className="text-[11px] text-destructive">
                      {memoryError}
                    </div>
                  )}
                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      onClick={() => {
                        setAddingMemory(false);
                        setNewMemoryText("");
                        setMemoryError(null);
                      }}
                    >
                      {t("common.cancel", "取消")}
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      className="h-6 px-2.5 text-xs"
                      disabled={!newMemoryText.trim() || savingMemory}
                    >
                      {t("common.save", "保存")}
                    </Button>
                  </div>
                </form>
              )}

              {memoryLoading ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  {t("common.loading", "加载中…")}
                </div>
              ) : atoms.length > 0 ? (
                <div className="space-y-2">
                  {!addingMemory && (
                    <button
                      type="button"
                      onClick={() => setAddingMemory(true)}
                      className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-dashed border-border/45 bg-transparent py-1.5 text-xs text-muted-foreground transition-colors hover:border-border/60 hover:bg-muted/40 hover:text-foreground dark:border-white/8 dark:hover:border-white/12"
                    >
                      <Plus className="size-3.5" aria-hidden />
                      <span>{t("project.bot.addMemory", "记一条")}</span>
                    </button>
                  )}
                  {atoms.map((atom) => (
                    <div
                      key={atom.id}
                      className="rounded-lg border border-border/40 bg-muted/25 px-3 py-2 text-xs leading-relaxed text-foreground dark:border-white/5 dark:bg-white/3"
                    >
                      {atom.assertion}
                    </div>
                  ))}
                </div>
              ) : !addingMemory ? (
                <div className="rounded-xl border border-border/40 bg-muted/30 px-4 py-7 text-center dark:border-white/5 dark:bg-white/3">
                  <Lightbulb
                    className="mx-auto size-5 text-muted-foreground"
                    aria-hidden
                  />
                  <div className="mt-2.5 text-[13px] font-medium text-foreground">
                    {memoryQuery.trim()
                      ? t("project.bot.noMemoryMatch", "没有匹配的记忆")
                      : t("project.bot.noMemoryTitle", "还没有记忆")}
                  </div>
                  {!memoryQuery.trim() && (
                    <>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {t(
                          "project.bot.noMemoryHint",
                          "在长期协作中学到的偏好与约定会沉淀在这里，你也可以随时手动记下规则。",
                        )}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        className="mt-3 h-7 gap-1 px-3 text-xs"
                        onClick={() => setAddingMemory(true)}
                      >
                        <Plus className="size-3.5" aria-hidden />
                        <span>
                          {t("project.bot.addFirstMemory", "记下第一条")}
                        </span>
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {tab === "files" && (
            <div className="space-y-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={fileQuery}
                  onChange={(e) => setFileQuery(e.target.value)}
                  placeholder={t(
                    "project.bot.searchFiles",
                    "搜 {{name}} 的文件",
                    {
                      name: agent.name,
                    },
                  )}
                  className="h-8 border-border/45 bg-muted/35 pl-8 text-xs focus-visible:border-border/60 focus-visible:ring-0 dark:border-white/6 dark:bg-white/4 dark:focus-visible:border-white/10"
                />
              </div>

              {filesLoading ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  {t("common.loading", "加载中…")}
                </div>
              ) : filteredFiles.length > 0 ? (
                <div className="space-y-0.5">
                  {filteredFiles.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => {
                        if (item.is_dir) {
                          onOpenWorkspace?.();
                        } else {
                          onOpenFile?.(item.path);
                        }
                      }}
                      className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 text-left text-xs text-foreground transition-colors hover:bg-muted/60"
                    >
                      {item.is_dir ? (
                        <Folder
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      ) : (
                        <FileText
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      )}
                      <span className="min-w-0 flex-1 truncate">
                        {entryName(item.path)}
                      </span>
                      {!item.is_dir && item.size != null && (
                        <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                          {formatFileSize(item.size)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                  {fileQuery.trim()
                    ? t("project.bot.noFileMatch", "没有匹配的文件")
                    : t(
                        "project.bot.noFilesHint",
                        "还没有文件。拖文件进来即可交给 {{name}}。",
                        {
                          name: agent.name,
                        },
                      )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex h-10 shrink-0 items-center justify-between border-t border-border/35 px-3.5 text-[11px] text-muted-foreground dark:border-white/5">
          {tab === "tasks" && (
            <>
              <span className="truncate tabular-nums">
                {runningCount > 0
                  ? t(
                      "project.bot.tasksFooterBusy",
                      "今天 {{today}} · {{running}} 个进行中",
                      {
                        today: todayCount,
                        running: runningCount,
                      },
                    )
                  : t(
                      "project.bot.tasksFooterIdle",
                      "今天 {{today}} · 没有在做的",
                      {
                        today: todayCount,
                      },
                    )}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (onOpenTrajectory) onOpenTrajectory();
                  else onNavigate?.("/cron");
                }}
                className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>{t("project.bot.workLog", "工作记录")}</span>
                <ChevronRight className="size-3" aria-hidden />
              </button>
            </>
          )}
          {tab === "memory" && (
            <>
              <span className="truncate">
                {t("project.bot.memoryShared", "所有对话共用")}
              </span>
              <button
                type="button"
                onClick={() => onNavigate?.("/memory")}
                className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>{t("project.bot.memoryManage", "记忆管理")}</span>
                <ChevronRight className="size-3" aria-hidden />
              </button>
            </>
          )}
          {tab === "files" && (
            <>
              <span className="truncate tabular-nums">
                {totalBytes > 0
                  ? t(
                      "project.bot.filesFooterSize",
                      "{{count}} 个文件 · {{size}}",
                      {
                        count: fileCount,
                        size: formatFileSize(totalBytes),
                      },
                    )
                  : t("project.bot.filesFooterCount", "{{count}} 个文件", {
                      count: fileCount,
                    })}
              </span>
              <button
                type="button"
                onClick={() => onOpenWorkspace?.()}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <FolderOpen className="size-3" aria-hidden />
                <span>{t("project.bot.openWorkspace", "打开工作区")}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
