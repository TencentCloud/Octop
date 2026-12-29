import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@octop/ui";
import {
  Activity,
  FilePen,
  FolderOpen,
  GitBranch,
  Globe,
  PanelRightClose,
  Terminal,
} from "lucide-react";
import type { ChatDockAddTabHandlers } from "../../pages/Chat/components/ChatDockPanel";
import {
  DESKTOP_DRAG_REGION_CLASS,
  DESKTOP_NO_DRAG_CLASS,
  chromeEndPadValue,
} from "../../utils/desktopChrome";

interface ProjectDockLauncherProps {
  addTab?: ChatDockAddTabHandlers;
  workspaceTitle?: string | null;
  isMobile?: boolean;
  onClose: () => void;
}

interface LauncherCardItem {
  key: string;
  label: string;
  icon: ReactNode;
  preview: ReactNode;
  disabled?: boolean;
  hint?: string;
  onClick: () => void;
}

function TerminalPreview({ repoName }: { repoName: string }) {
  return (
    <div className="flex h-16 w-24 flex-col justify-center gap-1 rounded-lg border border-zinc-800/80 bg-zinc-900 px-3 font-mono shadow-xs dark:border-white/8 dark:bg-zinc-950">
      <span className="truncate text-[9px] leading-tight text-zinc-400">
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
    <div className="flex h-16 w-24 flex-col gap-1.5 rounded-lg border border-border/70 bg-background p-2 shadow-xs dark:border-white/10 dark:bg-zinc-900">
      <div className="flex items-center gap-1">
        <span className="size-1.5 rounded-full bg-rose-400/75" />
        <span className="size-1.5 rounded-full bg-amber-400/75" />
        <span className="size-1.5 rounded-full bg-emerald-400/75" />
      </div>
      <div className="h-3.5 w-full rounded-[3px] bg-sky-400/25 dark:bg-sky-400/20" />
      <div className="grid flex-1 grid-cols-2 gap-1.5">
        <div className="rounded-[3px] bg-muted-foreground/15 dark:bg-white/8" />
        <div className="rounded-[3px] bg-amber-400/25 dark:bg-amber-400/20" />
      </div>
    </div>
  );
}

function FilesPreview() {
  return (
    <div className="flex h-16 w-24 flex-col justify-center gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-2 shadow-xs dark:border-white/10 dark:bg-zinc-900">
      <div className="flex items-center gap-1.5">
        <span className="size-2 shrink-0 rounded-[2px] bg-amber-400/85" />
        <span className="h-1.5 w-10 rounded-full bg-muted-foreground/35 dark:bg-zinc-400/45" />
      </div>
      <div className="flex items-center gap-1.5 pl-2.5">
        <span className="h-1.5 w-9 rounded-full bg-sky-400/65" />
        <span className="ml-auto size-1.5 shrink-0 rounded-full bg-emerald-400/80" />
      </div>
      <div className="flex items-center gap-1.5 pl-2.5">
        <span className="h-1.5 w-7 rounded-full bg-muted-foreground/25 dark:bg-zinc-500/45" />
      </div>
    </div>
  );
}

function GitPreview() {
  return (
    <div className="flex h-16 w-24 flex-col justify-between rounded-lg border border-border/70 bg-background px-2.5 py-2 shadow-xs dark:border-white/10 dark:bg-zinc-900">
      <span className="w-fit rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[8px] leading-none text-violet-600 dark:text-violet-300">
        main
      </span>
      <svg
        viewBox="0 0 76 20"
        className="h-5 w-full"
        fill="none"
        strokeLinecap="round"
      >
        <path
          d="M8 14H68"
          strokeWidth="1.75"
          className="stroke-violet-400/55"
        />
        <path
          d="M20 14C28 14 32 5 44 5C54 5 54 14 60 14"
          strokeWidth="1.75"
          className="stroke-emerald-400/75"
        />
        <circle
          cx="12"
          cy="14"
          r="2.6"
          className="fill-violet-500 dark:fill-violet-400"
        />
        <circle
          cx="44"
          cy="5"
          r="2.6"
          className="fill-emerald-500 dark:fill-emerald-400"
        />
        <circle
          cx="64"
          cy="14"
          r="2.6"
          className="fill-violet-500 dark:fill-violet-400"
        />
      </svg>
    </div>
  );
}

function ArtifactsPreview() {
  return (
    <div className="relative flex h-16 w-24 items-center justify-center">
      <div className="absolute h-13 w-10 -translate-x-3.5 -rotate-8 rounded-md border border-border/70 bg-card shadow-xs dark:border-white/10 dark:bg-zinc-800/75" />
      <div className="absolute h-13 w-10 translate-x-3.5 rotate-8 rounded-md border border-border/70 bg-card shadow-xs dark:border-white/10 dark:bg-zinc-800/75" />
      <div className="relative z-1 flex h-14 w-11 flex-col justify-center gap-1.5 rounded-md border border-border/80 bg-background px-2 py-2 shadow-sm dark:border-white/15 dark:bg-zinc-900">
        <span className="h-1.5 w-full rounded-full bg-rose-400/75" />
        <span className="h-1 w-5 rounded-full bg-muted-foreground/35 dark:bg-zinc-400/45" />
        <span className="h-1 w-6 rounded-full bg-muted-foreground/25 dark:bg-zinc-500/40" />
      </div>
    </div>
  );
}

function TrajectoryPreview() {
  return (
    <div className="flex h-16 w-24 items-center justify-center rounded-lg border border-border/70 bg-background px-2.5 py-2 shadow-xs dark:border-white/10 dark:bg-zinc-900">
      <svg
        viewBox="0 0 76 36"
        className="h-9 w-full"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M6 28H70"
          strokeWidth="1"
          className="stroke-border/60 dark:stroke-white/8"
        />
        <path
          d="M10 26 C 22 26, 26 10, 38 10 C 50 10, 54 18, 66 14"
          strokeWidth="1.75"
          className="stroke-cyan-500/70 dark:stroke-cyan-400/75"
        />
        <circle cx="10" cy="26" r="2.5" className="fill-emerald-500" />
        <circle cx="38" cy="10" r="5" className="fill-cyan-400/20" />
        <circle
          cx="38"
          cy="10"
          r="2.6"
          className="fill-cyan-500 dark:fill-cyan-400"
        />
        <circle cx="66" cy="14" r="2.5" className="fill-sky-400/80" />
      </svg>
    </div>
  );
}

export function ProjectDockLauncher({
  addTab,
  workspaceTitle,
  isMobile = false,
  onClose,
}: ProjectDockLauncherProps) {
  const { t } = useTranslation();

  const cards = useMemo<LauncherCardItem[]>(() => {
    const out: LauncherCardItem[] = [];
    const repoName = workspaceTitle?.trim() || "project";

    if (addTab?.onOpenTerminal) {
      out.push({
        key: "terminal",
        label: t("project.dock.terminal", "终端"),
        icon: <Terminal className="size-3.5" />,
        onClick: addTab.onOpenTerminal,
        preview: <TerminalPreview repoName={repoName} />,
      });
    }

    if (addTab?.onOpenBrowser) {
      out.push({
        key: "browser",
        label: t("project.dock.browser", "浏览器"),
        icon: <Globe className="size-3.5" />,
        onClick: addTab.onOpenBrowser,
        preview: <BrowserPreview />,
      });
    }

    if (addTab?.onOpenWorkspace) {
      out.push({
        key: "workspace",
        label: t("project.dock.files", "文件"),
        icon: <FolderOpen className="size-3.5" />,
        disabled: addTab.workspaceDisabled,
        hint: addTab.workspaceDisabledHint,
        onClick: addTab.onOpenWorkspace,
        preview: <FilesPreview />,
      });
    }

    if (addTab?.onOpenGit) {
      out.push({
        key: "git",
        label: t("project.dock.git", "Git"),
        icon: <GitBranch className="size-3.5" />,
        onClick: addTab.onOpenGit,
        preview: <GitPreview />,
      });
    }

    if (addTab?.onOpenFiles) {
      out.push({
        key: "files",
        label: t("project.dock.artifacts", "制品"),
        icon: <FilePen className="size-3.5" />,
        onClick: addTab.onOpenFiles,
        preview: <ArtifactsPreview />,
      });
    }

    if (addTab?.onOpenTrajectory) {
      out.push({
        key: "trajectory",
        label: t("project.dock.trajectory", "运行轨迹"),
        icon: <Activity className="size-3.5" />,
        disabled: addTab.trajectoryDisabled,
        hint: addTab.trajectoryDisabledHint,
        onClick: addTab.onOpenTrajectory,
        preview: <TrajectoryPreview />,
      });
    }

    return out;
  }, [addTab, t, workspaceTitle]);

  return (
    <div
      data-testid="project-dock-launcher"
      className="flex h-full min-h-0 w-full flex-col bg-background"
    >
      <div
        className={`flex h-11 shrink-0 items-center justify-between border-b border-border/60 px-3 ${
          !isMobile ? DESKTOP_DRAG_REGION_CLASS : ""
        }`}
        style={
          !isMobile ? { paddingInlineEnd: chromeEndPadValue(12) } : undefined
        }
      >
        <h2 className="m-0 text-[13px] font-medium text-foreground">
          {t("project.dock.openTabTitle", "工具面板")}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("chat.closeSidePanel", "收起侧栏")}
          className={`size-7 rounded-md text-muted-foreground hover:text-foreground ${
            !isMobile ? DESKTOP_NO_DRAG_CLASS : ""
          }`}
        >
          <PanelRightClose className="size-4" />
        </Button>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-8">
        <div className="w-full max-w-88">
          <div className="grid grid-cols-2 gap-2.5">
            {cards.map((item) => (
              <button
                key={item.key}
                type="button"
                disabled={item.disabled}
                title={item.disabled ? item.hint : undefined}
                onClick={item.onClick}
                className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border/70 bg-card/60 p-1.5 text-left transition-colors hover:enabled:border-border hover:enabled:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <div
                  aria-hidden="true"
                  className="flex h-24 w-full items-center justify-center overflow-hidden rounded-lg bg-muted/45 p-3 dark:bg-zinc-900/70"
                >
                  <div className="transition-transform duration-200 group-hover:enabled:-translate-y-0.5">
                    {item.preview}
                  </div>
                </div>
                <div className="flex w-full items-center gap-1.5 px-1.5 pt-2 pb-1">
                  <span className="text-muted-foreground transition-colors group-hover:enabled:text-foreground">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                    {item.label}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
