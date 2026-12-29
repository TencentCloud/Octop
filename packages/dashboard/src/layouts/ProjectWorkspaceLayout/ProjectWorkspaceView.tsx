import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  FolderGit2,
  FolderOpen,
  Kanban,
  MessageSquarePlus,
  Pin,
  Play,
  Send,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Separator,
  cn,
} from "@octop/ui";
import type { WorkspaceProject } from "./types";
import type { ProjectWorkspaceTab } from "./projectStore";

interface ProjectWorkspaceViewProps {
  project: WorkspaceProject | null;
  activeTab: Extract<ProjectWorkspaceTab, "overview" | "board">;
  onStartTaskWithPrompt: (project: WorkspaceProject, prompt?: string) => void;
  onOpenThread: (project: WorkspaceProject, threadId: string) => void;
  onOpenWorkbench: () => void;
  onOpenCreateProject: () => void;
}

const QUICK_TEMPLATES = [
  {
    key: "arch",
    title: "梳理项目架构与关键模块",
    prompt: "请帮我快速梳理当前项目的核心目录结构、关键模块职责与入口流程。",
  },
  {
    key: "debug",
    title: "排查最近异常与构建问题",
    prompt:
      "请帮我检查当前工作区最近的日志或改动，定位潜在错误并给出修复方案。",
  },
  {
    key: "summary",
    title: "整理进展与行动清单",
    prompt:
      "请结合当前项目上下文，总结近期进展并列出下一步优先级最高的 3 项任务。",
  },
  {
    key: "test",
    title: "补充核心路径测试用例",
    prompt: "请针对当前项目的核心业务逻辑，设计并编写边界清晰的单元测试用例。",
  },
] as const;

function formatRelativeTime(unixSec?: number): string {
  if (!unixSec) return "—";
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000 - unixSec));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

export default function ProjectWorkspaceView({
  project,
  activeTab,
  onStartTaskWithPrompt,
  onOpenThread,
  onOpenWorkbench,
  onOpenCreateProject,
}: ProjectWorkspaceViewProps) {
  const { t } = useTranslation();
  const [quickPrompt, setQuickPrompt] = useState("");

  if (!project) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-background p-8 text-center">
        <div className="flex size-12 items-center justify-center rounded-xl border border-border bg-secondary">
          <FolderOpen className="size-6 text-foreground" />
        </div>
        <div className="max-w-sm space-y-1">
          <h2 className="text-base font-semibold text-foreground">
            {t("projectWorkspace.emptyWorkspaceTitle", "选择一个项目开始工作")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "projectWorkspace.emptyWorkspaceDesc",
              "从左侧项目空间选择一个专家项目，或新建自定义项目以项目制组织你的 AI 协作任务。",
            )}
          </p>
        </div>
        <Button variant="default" size="sm" onClick={onOpenCreateProject}>
          {t("projectWorkspace.newProject", "新建项目")}
        </Button>
      </div>
    );
  }

  const runningThreads = project.threads.filter((th) => th.turn_active);
  const attentionThreads = project.threads.filter(
    (th) => !th.turn_active && (th.awaiting_user || th.pinned),
  );
  const completedThreads = project.threads.filter(
    (th) => !th.turn_active && !th.awaiting_user && !th.pinned,
  );

  const handleQuickSubmit = (e: FormEvent) => {
    e.preventDefault();
    const prompt = quickPrompt.trim();
    onStartTaskWithPrompt(project, prompt || undefined);
    setQuickPrompt("");
  };

  if (activeTab === "board") {
    const columns = [
      {
        id: "running",
        title: t("projectWorkspace.colRunning", "进行中"),
        icon: Play,
        items: runningThreads,
        badgeVariant: "success" as const,
      },
      {
        id: "attention",
        title: t("projectWorkspace.colAttention", "待确认 / 置顶"),
        icon: Pin,
        items: attentionThreads,
        badgeVariant: "warning" as const,
      },
      {
        id: "done",
        title: t("projectWorkspace.colHistory", "历史任务"),
        icon: CheckCircle2,
        items: completedThreads,
        badgeVariant: "subtle" as const,
      },
    ];

    return (
      <div className="h-full overflow-y-auto bg-background p-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="flex items-center gap-2 text-lg font-semibold text-foreground">
                <Kanban className="size-4" />
                {project.name} · {t("projectWorkspace.tabBoard", "任务看板")}
              </h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t(
                  "projectWorkspace.boardDesc",
                  "按执行状态追踪该项目下的所有对话任务，点击卡片直接进入继续协作。",
                )}
              </p>
            </div>
            <Button
              variant="default"
              size="sm"
              onClick={() => onStartTaskWithPrompt(project)}
              className="gap-1.5"
            >
              <MessageSquarePlus className="size-3.5" />
              {t("projectWorkspace.newTask", "新建任务")}
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {columns.map((col) => {
              const Icon = col.icon;
              return (
                <div
                  key={col.id}
                  className="flex flex-col gap-2.5 rounded-xl border border-border bg-secondary/50 p-3"
                >
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Icon className="size-3.5 text-muted-foreground" />
                      {col.title}
                    </div>
                    <Badge variant={col.badgeVariant}>{col.items.length}</Badge>
                  </div>

                  {col.items.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-border bg-background/60 px-3 py-6 text-center text-xs text-muted-foreground">
                      {t("projectWorkspace.noTasksInCol", "暂无任务")}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {col.items.map((th) => (
                        <Card
                          key={th.thread_id}
                          onClick={() => onOpenThread(project, th.thread_id)}
                          className="cursor-pointer hover:bg-secondary/70"
                        >
                          <CardHeader className="p-3">
                            <div className="flex items-start justify-between gap-2">
                              <CardTitle className="line-clamp-2 text-xs font-medium">
                                {th.title?.trim() ||
                                  t("chat.untitled", "未命名任务")}
                              </CardTitle>
                              {th.pinned ? (
                                <Pin className="size-3 shrink-0 text-muted-foreground" />
                              ) : null}
                            </div>
                            <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                              <span className="flex items-center gap-1">
                                <Clock className="size-3" />
                                {formatRelativeTime(th.last_active)}
                              </span>
                              {th.conversation_mode ? (
                                <Badge
                                  variant="outline"
                                  className="text-[10px]"
                                >
                                  {th.conversation_mode}
                                </Badge>
                              ) : null}
                            </div>
                          </CardHeader>
                        </Card>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-background p-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        {/* Project Hero Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-foreground">
              {project.kind === "custom" ? (
                <FolderGit2 className="size-5" />
              ) : (
                <Bot className="size-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight text-foreground">
                  {project.name}
                </h1>
                <Badge variant={project.running ? "success" : "subtle"}>
                  {project.running
                    ? t("projectWorkspace.statusRunning", "运行中")
                    : t("projectWorkspace.statusStopped", "已停止")}
                </Badge>
                {project.agent?.default_model ? (
                  <Badge variant="outline">{project.agent.default_model}</Badge>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {project.description ||
                  t(
                    "projectWorkspace.defaultProjectDesc",
                    "以项目为上下文边界，统一管理对话任务、工具能力与工作区产出。",
                  )}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-0.5 font-mono">
                  {project.workspacePath}
                </span>
                {project.agent?.knowledge_base_ids?.length ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5">
                    KB · {project.agent.knowledge_base_ids.length}
                  </span>
                ) : null}
                {project.agent?.mcp_servers?.length ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5">
                    MCP · {project.agent.mcp_servers.length}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenWorkbench}
              className="gap-1.5"
            >
              <Terminal className="size-3.5" />
              {t("nav.workbench", "工作台")}
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => onStartTaskWithPrompt(project)}
              className="gap-1.5"
            >
              <MessageSquarePlus className="size-3.5" />
              {t("projectWorkspace.newTask", "新建任务")}
            </Button>
          </div>
        </div>

        {/* Quick Task Composer */}
        <Card className="overflow-hidden border-border bg-card">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <Sparkles className="size-4" />
              {t("projectWorkspace.quickLaunchTitle", "发起项目任务")}
            </CardTitle>
            <CardDescription>
              {t(
                "projectWorkspace.quickLaunchDesc",
                "输入目标或选择一个任务模板，立即在当前项目上下文中启动协作对话。",
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              onSubmit={handleQuickSubmit}
              className="flex items-center gap-2"
            >
              <Input
                value={quickPrompt}
                onChange={(e) => setQuickPrompt(e.target.value)}
                placeholder={t(
                  "projectWorkspace.quickPromptPlaceholder",
                  `向 ${project.name} 下达一个新任务...`,
                )}
                className="h-10 flex-1 rounded-lg bg-background text-sm"
              />
              <Button
                type="submit"
                size="default"
                className="h-10 gap-1.5 px-4"
              >
                <Send className="size-3.5" />
                {t("projectWorkspace.launch", "开始")}
              </Button>
            </form>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.key}
                  type="button"
                  onClick={() => onStartTaskWithPrompt(project, tpl.prompt)}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Zap className="size-3" />
                  {tpl.title}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Compact Metrics Row */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Card>
            <CardHeader className="p-3.5">
              <CardDescription>
                {t("projectWorkspace.metricTotalTasks", "项目任务")}
              </CardDescription>
              <div className="text-2xl font-semibold tracking-tight text-foreground">
                {project.threads.length}
              </div>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="p-3.5">
              <CardDescription>
                {t("projectWorkspace.metricActiveTasks", "运行中任务")}
              </CardDescription>
              <div className="text-2xl font-semibold tracking-tight text-foreground">
                {runningThreads.length}
              </div>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="p-3.5">
              <CardDescription>
                {t("projectWorkspace.metricAttention", "待确认 / 置顶")}
              </CardDescription>
              <div className="text-2xl font-semibold tracking-tight text-foreground">
                {attentionThreads.length}
              </div>
            </CardHeader>
          </Card>
        </div>

        <Separator />

        {/* Recent Project Tasks */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              {t("projectWorkspace.recentTasks", "最近任务")}
            </h2>
            <span className="text-xs text-muted-foreground">
              {project.threads.length} {t("projectWorkspace.itemsUnit", "条")}
            </span>
          </div>

          {project.threads.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <p className="text-xs text-muted-foreground">
                  {t("projectWorkspace.noRecentTasks", "该项目还没有任务记录")}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onStartTaskWithPrompt(project)}
                >
                  {t("projectWorkspace.startFirstTask", "开始第一个任务")}
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {project.threads.slice(0, 8).map((th) => (
                <Card
                  key={th.thread_id}
                  onClick={() => onOpenThread(project, th.thread_id)}
                  className={cn("group cursor-pointer hover:bg-secondary/60")}
                >
                  <CardHeader className="p-4 pb-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="line-clamp-1 text-sm">
                        {th.title?.trim() || t("chat.untitled", "未命名任务")}
                      </CardTitle>
                      {th.turn_active ? (
                        <Badge variant="success">
                          {t("projectWorkspace.colRunning", "进行中")}
                        </Badge>
                      ) : th.awaiting_user ? (
                        <Badge variant="warning">
                          {t("projectWorkspace.awaitingUser", "待确认")}
                        </Badge>
                      ) : null}
                    </div>
                    <CardDescription className="flex items-center gap-2">
                      <Clock className="size-3" />
                      {formatRelativeTime(th.last_active)}
                      {th.conversation_mode ? ` · ${th.conversation_mode}` : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardFooter className="bg-secondary/40 py-2 text-xs text-muted-foreground">
                    <span className="truncate font-mono text-[11px]">
                      {th.thread_id.slice(0, 12)}
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium text-foreground transition-transform group-hover:translate-x-0.5">
                      {t("projectWorkspace.openTask", "进入任务")}
                      <ArrowRight className="size-3" />
                    </span>
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
