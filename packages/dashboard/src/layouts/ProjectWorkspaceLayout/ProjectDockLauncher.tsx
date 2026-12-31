import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Tooltip, cn } from "@octop/ui";
import {
  Activity,
  FilePen,
  FolderOpen,
  GitBranch,
  Globe,
  Maximize2,
  Minimize2,
  PanelRight,
  Terminal,
} from "lucide-react";
import {
  DockAddTabButton,
  type ChatDockAddTabHandlers,
} from "../../pages/Chat/components/ChatDockAddTabButton";
import {
  countGitChanges,
  useWorkspaceGitStatus,
} from "./useWorkspaceGitStatus";
import {
  DESKTOP_DRAG_REGION_CLASS,
  DESKTOP_NO_DRAG_CLASS,
  chromeEndPadValue,
} from "../../utils/desktopChrome";

interface ProjectDockLauncherProps {
  addTab?: ChatDockAddTabHandlers;
  workspaceId?: string | null;
  workspaceTitle?: string | null;
  isMobile?: boolean;
  maximized?: boolean;
  onToggleMaximize?: () => void;
  projectFramed?: boolean;
  onClose: () => void;
}

interface LauncherCardItem {
  key: string;
  label: string;
  icon: ReactNode;
  tintClass: string;
  preview: ReactNode;
  disabled?: boolean;
  hint?: string;
  onClick: () => void;
}

function TerminalPreview({ repoName }: { repoName: string }) {
  return (
    <div className="flex h-17 w-full max-w-44 flex-col justify-center gap-1 rounded-t-lg border border-b-0 border-zinc-800/70 bg-zinc-900 px-3 font-mono shadow-xs dark:border-white/7 dark:bg-zinc-950">
      <span className="truncate text-[10px] leading-tight text-zinc-400">
        {repoName}
      </span>
      <span className="flex items-center gap-1 text-[10px] leading-none text-emerald-400">
        <span>&gt;</span>
        <span className="inline-block h-2.5 w-1.5 rounded-[1px] bg-emerald-400/85" />
      </span>
    </div>
  );
}

function BrowserPreview() {
  return (
    <div className="flex h-17 w-full max-w-44 flex-col gap-1.5 rounded-t-lg border border-b-0 border-border/45 bg-background p-2 shadow-xs dark:border-white/7 dark:bg-zinc-900">
      <div className="flex items-center gap-1">
        <span className="size-1.5 rounded-full bg-rose-400/80" />
        <span className="size-1.5 rounded-full bg-amber-400/80" />
        <span className="size-1.5 rounded-full bg-emerald-400/80" />
      </div>
      <div className="grid flex-1 grid-cols-3 gap-1.5">
        <div className="rounded-[3px] bg-orange-400/35 dark:bg-orange-400/25" />
        <div className="rounded-[3px] bg-sky-400/35 dark:bg-sky-400/25" />
        <div className="rounded-[3px] bg-emerald-400/35 dark:bg-emerald-400/25" />
      </div>
    </div>
  );
}

function FilesPreview({ changeCount }: { changeCount: number }) {
  return (
    <div className="flex h-17 w-full max-w-44 flex-col justify-center gap-1.5 rounded-t-lg border border-b-0 border-border/45 bg-background px-2.5 py-2 shadow-xs dark:border-white/7 dark:bg-zinc-900">
      <div className="flex items-center gap-1.5">
        <span className="size-2 shrink-0 rounded-[2px] bg-amber-400/85" />
        <span className="h-1.5 w-14 rounded-full bg-muted-foreground/35 dark:bg-zinc-400/45" />
      </div>
      <div className="flex items-center gap-1.5 pl-2.5">
        <span className="h-1.5 w-12 rounded-full bg-sky-400/65" />
        <span className="ml-auto size-1.5 shrink-0 rounded-full bg-emerald-400/80" />
      </div>
      <div className="flex items-center gap-1.5 pl-2.5">
        <span className="h-1.5 w-10 rounded-full bg-muted-foreground/25 dark:bg-zinc-500/45" />
        {changeCount > 0 ? (
          <span className="ml-auto font-mono text-[8px] leading-none text-amber-600 dark:text-amber-300 tabular-nums">
            {changeCount}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function GitPreview({
  branch,
  changeCount,
}: {
  branch?: string | null;
  changeCount: number;
}) {
  const dots = Math.min(Math.max(changeCount, branch ? 3 : 0), 5);
  return (
    <div className="flex h-17 w-full max-w-44 flex-col justify-between rounded-t-lg border border-b-0 border-border/45 bg-background px-2.5 py-2 shadow-xs dark:border-white/7 dark:bg-zinc-900">
      <div className="flex items-center justify-between gap-1">
        <span className="max-w-28 truncate rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[8px] leading-none text-violet-600 dark:text-violet-300">
          {branch || "main"}
        </span>
        {dots > 0 ? (
          <span className="flex items-center gap-0.5" aria-hidden>
            {Array.from({ length: dots }).map((_, idx) => (
              <span
                key={idx}
                className="size-1.5 rounded-[1px] bg-emerald-500/80 dark:bg-emerald-400/80"
              />
            ))}
          </span>
        ) : null}
      </div>
      <svg
        viewBox="0 0 120 18"
        className="h-4.5 w-full"
        fill="none"
        strokeLinecap="round"
      >
        <path
          d="M6 12H114"
          strokeWidth="1.6"
          className="stroke-violet-400/55"
        />
        <path
          d="M28 12C40 12 46 4 62 4C78 4 82 12 92 12"
          strokeWidth="1.6"
          className="stroke-emerald-400/75"
        />
        <circle
          cx="18"
          cy="12"
          r="2.5"
          className="fill-violet-500 dark:fill-violet-400"
        />
        <circle
          cx="62"
          cy="4"
          r="2.5"
          className="fill-emerald-500 dark:fill-emerald-400"
        />
        <circle
          cx="102"
          cy="12"
          r="2.5"
          className="fill-violet-500 dark:fill-violet-400"
        />
      </svg>
    </div>
  );
}

function ArtifactsPreview() {
  return (
    <div className="relative flex h-17 w-full max-w-44 items-end justify-center">
      <div className="absolute bottom-0 h-13 w-11 -translate-x-5 -rotate-8 rounded-t-md border border-b-0 border-border/45 bg-card shadow-xs dark:border-white/7 dark:bg-zinc-800/75" />
      <div className="absolute bottom-0 h-13 w-11 translate-x-5 rotate-8 rounded-t-md border border-b-0 border-border/45 bg-card shadow-xs dark:border-white/7 dark:bg-zinc-800/75" />
      <div className="relative z-1 flex h-15 w-14 flex-col justify-center gap-1.5 rounded-t-md border border-b-0 border-border/45 bg-background px-2.5 py-2 shadow-sm dark:border-white/7 dark:bg-zinc-900">
        <span className="h-1.5 w-full rounded-full bg-orange-400/75" />
        <span className="h-1 w-6 rounded-full bg-muted-foreground/35 dark:bg-zinc-400/45" />
        <span className="h-1 w-8 rounded-full bg-muted-foreground/25 dark:bg-zinc-500/40" />
      </div>
    </div>
  );
}

function TrajectoryPreview() {
  return (
    <div className="flex h-17 w-full max-w-44 items-center justify-center rounded-t-lg border border-b-0 border-border/45 bg-background px-2.5 py-2 shadow-xs dark:border-white/7 dark:bg-zinc-900">
      <svg
        viewBox="0 0 116 34"
        className="h-8.5 w-full"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M4 26H112"
          strokeWidth="1"
          className="stroke-border/60 dark:stroke-white/8"
        />
        <path
          d="M10 24 C 30 24, 38 9, 58 9 C 78 9, 86 17, 106 13"
          strokeWidth="1.75"
          className="stroke-emerald-500/75 dark:stroke-emerald-400/80"
        />
        <circle cx="10" cy="24" r="2.6" className="fill-emerald-500" />
        <circle cx="58" cy="9" r="5" className="fill-emerald-400/20" />
        <circle
          cx="58"
          cy="9"
          r="2.6"
          className="fill-emerald-500 dark:fill-emerald-400"
        />
        <circle cx="106" cy="13" r="2.6" className="fill-sky-400/85" />
      </svg>
    </div>
  );
}

export function ProjectDockLauncher({
  addTab,
  workspaceId = null,
  workspaceTitle,
  isMobile = false,
  maximized = false,
  onToggleMaximize,
  projectFramed = true,
  onClose,
}: ProjectDockLauncherProps) {
  const { t } = useTranslation();
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const { data: gitStatus } = useWorkspaceGitStatus(
    workspaceId,
    Boolean(workspaceId),
  );
  const changeCount = countGitChanges(gitStatus);

  const cards = useMemo<LauncherCardItem[]>(() => {
    const out: LauncherCardItem[] = [];
    const repoName = workspaceTitle?.trim() || "project";

    if (addTab?.onOpenTerminal) {
      out.push({
        key: "terminal",
        label: t("project.dock.terminal", "终端"),
        icon: <Terminal className="size-3.5" />,
        tintClass: "bg-zinc-500/12 dark:bg-zinc-500/18",
        onClick: addTab.onOpenTerminal,
        preview: <TerminalPreview repoName={repoName} />,
      });
    }

    if (addTab?.onOpenBrowser) {
      out.push({
        key: "browser",
        label: t("project.dock.browser", "浏览器"),
        icon: <Globe className="size-3.5" />,
        tintClass: "bg-sky-500/12 dark:bg-sky-500/18",
        onClick: addTab.onOpenBrowser,
        preview: <BrowserPreview />,
      });
    }

    if (addTab?.onOpenWorkspace) {
      out.push({
        key: "workspace",
        label: t("project.dock.files", "文件"),
        icon: <FolderOpen className="size-3.5" />,
        tintClass: "bg-amber-500/12 dark:bg-amber-500/16",
        disabled: addTab.workspaceDisabled,
        hint: addTab.workspaceDisabledHint,
        onClick: addTab.onOpenWorkspace,
        preview: <FilesPreview changeCount={changeCount} />,
      });
    }

    if (addTab?.onOpenGit) {
      out.push({
        key: "git",
        label: t("project.dock.git", "Git"),
        icon: <GitBranch className="size-3.5" />,
        tintClass: "bg-violet-500/12 dark:bg-violet-500/18",
        onClick: addTab.onOpenGit,
        preview: (
          <GitPreview
            branch={gitStatus?.branch ?? null}
            changeCount={changeCount}
          />
        ),
      });
    }

    if (addTab?.onOpenFiles) {
      out.push({
        key: "files",
        label: t("project.dock.artifacts", "制品"),
        icon: <FilePen className="size-3.5" />,
        tintClass: "bg-orange-500/12 dark:bg-orange-500/16",
        onClick: addTab.onOpenFiles,
        preview: <ArtifactsPreview />,
      });
    }

    if (addTab?.onOpenTrajectory) {
      out.push({
        key: "trajectory",
        label: t("project.dock.trajectory", "运行轨迹"),
        icon: <Activity className="size-3.5" />,
        tintClass: "bg-emerald-500/12 dark:bg-emerald-500/16",
        disabled: addTab.trajectoryDisabled,
        hint: addTab.trajectoryDisabledHint,
        onClick: addTab.onOpenTrajectory,
        preview: <TrajectoryPreview />,
      });
    }

    return out;
  }, [addTab, changeCount, gitStatus?.branch, t, workspaceTitle]);

  return (
    <div
      data-testid="project-dock-launcher"
      className={cn(
        "flex h-full min-h-0 w-full flex-col",
        projectFramed ? "bg-transparent" : "bg-background",
      )}
    >
      <div
        className={cn(
          "flex h-11 shrink-0 items-center justify-between px-1",
          !projectFramed && "border-b border-border/60 px-3",
          !isMobile && DESKTOP_DRAG_REGION_CLASS,
        )}
        style={
          !isMobile ? { paddingInlineEnd: chromeEndPadValue(4) } : undefined
        }
      >
        <div
          className={cn(
            "flex min-w-0 items-center gap-1",
            !isMobile && DESKTOP_NO_DRAG_CLASS,
          )}
        >
          {addTab ? (
            <DockAddTabButton
              mode="right"
              addTab={addTab}
              openTabs={[]}
              menuOpen={addMenuOpen}
              onMenuOpenChange={setAddMenuOpen}
              projectFramed={projectFramed}
            />
          ) : null}
        </div>
        <div
          className={cn(
            "flex shrink-0 items-center gap-0.5",
            !isMobile && DESKTOP_NO_DRAG_CLASS,
          )}
        >
          {onToggleMaximize && !isMobile ? (
            <Tooltip
              title={
                maximized
                  ? t("project.dock.restore", "还原")
                  : t("project.dock.maximize", "最大化")
              }
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onToggleMaximize}
                aria-label={
                  maximized
                    ? t("project.dock.restore", "还原")
                    : t("project.dock.maximize", "最大化")
                }
                aria-pressed={maximized}
                className="size-7 rounded-md text-muted-foreground hover:text-foreground"
              >
                {maximized ? (
                  <Minimize2 className="size-3.75" />
                ) : (
                  <Maximize2 className="size-3.75" />
                )}
              </Button>
            </Tooltip>
          ) : null}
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

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-5 py-6",
          projectFramed &&
            "rounded-xl border border-border/45 bg-background dark:border-white/6",
        )}
      >
        <div className="w-full max-w-md">
          <div className="grid grid-cols-2 gap-3">
            {cards.map((item) => (
              <button
                key={item.key}
                type="button"
                disabled={item.disabled}
                title={item.disabled ? item.hint : undefined}
                onClick={item.onClick}
                className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border/45 bg-card/80 text-left transition-colors hover:enabled:border-border/60 hover:enabled:bg-accent/30 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/6 dark:bg-zinc-900/80 dark:hover:enabled:border-white/10"
              >
                <div
                  aria-hidden="true"
                  className={cn(
                    "flex h-24 w-full items-end justify-center overflow-hidden px-3 pt-3",
                    item.tintClass,
                  )}
                >
                  <div className="flex w-full justify-center transition-transform duration-200 group-hover:enabled:-translate-y-0.5">
                    {item.preview}
                  </div>
                </div>
                <div className="flex h-9.5 w-full items-center gap-2 border-t border-border/35 bg-card px-3 dark:border-white/5 dark:bg-zinc-900/95">
                  <span className="shrink-0 text-muted-foreground transition-colors group-hover:enabled:text-foreground">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                    {item.label}
                  </span>
                  {item.disabled && item.hint ? (
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {item.hint}
                    </span>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
