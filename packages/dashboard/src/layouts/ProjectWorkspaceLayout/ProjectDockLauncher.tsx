import { useEffect, useMemo, type ReactNode } from "react";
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
  shortcut: string;
  icon: ReactNode;
  preview: ReactNode;
  disabled?: boolean;
  hint?: string;
  onClick: () => void;
}

function isEditableFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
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
        shortcut: "T",
        icon: <Terminal className="size-3.5" />,
        onClick: addTab.onOpenTerminal,
        preview: (
          <div className="flex h-full w-full flex-col justify-center rounded-md bg-zinc-900 px-2.5 py-2 font-mono text-[10px] leading-snug text-zinc-200 dark:bg-zinc-950">
            <span className="truncate text-zinc-400">{repoName}</span>
            <span className="mt-0.5 flex items-center gap-1 text-emerald-400">
              <span>&gt;</span>
              <span className="inline-block h-2.5 w-1.5 rounded-[1px] bg-zinc-300/80" />
            </span>
          </div>
        ),
      });
    }

    if (addTab?.onOpenBrowser) {
      out.push({
        key: "browser",
        label: t("project.dock.browser", "浏览器"),
        shortcut: "B",
        icon: <Globe className="size-3.5" />,
        onClick: addTab.onOpenBrowser,
        preview: (
          <div className="flex h-full w-full flex-col rounded-md border border-sky-200/70 bg-white/95 p-1.5 dark:border-sky-500/20 dark:bg-zinc-900">
            <div className="mb-1.5 flex items-center gap-1">
              <span className="size-1.5 rounded-full bg-rose-400/80" />
              <span className="size-1.5 rounded-full bg-amber-400/80" />
              <span className="size-1.5 rounded-full bg-emerald-400/80" />
            </div>
            <div className="grid flex-1 grid-cols-3 gap-1">
              <div className="rounded bg-orange-400/75" />
              <div className="rounded bg-sky-400/75" />
              <div className="rounded bg-emerald-400/75" />
            </div>
          </div>
        ),
      });
    }

    if (addTab?.onOpenWorkspace) {
      out.push({
        key: "workspace",
        label: t("project.dock.files", "文件"),
        shortcut: "F",
        icon: <FolderOpen className="size-3.5" />,
        disabled: addTab.workspaceDisabled,
        hint: addTab.workspaceDisabledHint,
        onClick: addTab.onOpenWorkspace,
        preview: (
          <div className="flex h-full w-full flex-col justify-center gap-1 rounded-md border border-amber-200/70 bg-white/95 px-2 py-1.5 dark:border-amber-500/20 dark:bg-zinc-900">
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-[2px] bg-amber-400/80" />
              <span className="h-1.5 w-12 rounded bg-muted-foreground/30" />
            </div>
            <div className="flex items-center gap-1.5 pl-2.5">
              <span className="h-1.5 w-10 rounded bg-sky-400/60" />
              <span className="ml-auto size-2.5 rounded-[2px] bg-emerald-400/70" />
            </div>
            <div className="flex items-center gap-1.5 pl-2.5">
              <span className="h-1.5 w-8 rounded bg-muted-foreground/25" />
            </div>
          </div>
        ),
      });
    }

    if (addTab?.onOpenGit) {
      out.push({
        key: "git",
        label: t("project.dock.git", "Git"),
        shortcut: "G",
        icon: <GitBranch className="size-3.5" />,
        onClick: addTab.onOpenGit,
        preview: (
          <div className="flex h-full w-full flex-col justify-between rounded-md border border-violet-200/70 bg-white/95 px-2 py-1.5 dark:border-violet-500/20 dark:bg-zinc-900">
            <span className="w-fit rounded bg-violet-100 px-1.5 py-px font-mono text-[9px] text-violet-700 dark:bg-violet-500/20 dark:text-violet-300">
              main
            </span>
            <div className="flex items-center justify-between gap-1">
              <span className="h-1.5 w-10 rounded bg-muted-foreground/25" />
              <span className="flex items-center gap-0.5">
                <span className="size-1.5 rounded-full bg-emerald-500" />
                <span className="size-1.5 rounded-full bg-emerald-500" />
                <span className="size-1.5 rounded-full bg-emerald-500/50" />
              </span>
            </div>
          </div>
        ),
      });
    }

    if (addTab?.onOpenFiles) {
      out.push({
        key: "files",
        label: t("project.dock.artifacts", "制品"),
        shortcut: "A",
        icon: <FilePen className="size-3.5" />,
        onClick: addTab.onOpenFiles,
        preview: (
          <div className="relative flex h-full w-full items-center justify-center">
            <div className="absolute h-10 w-10 -translate-x-3 -rotate-6 rounded border border-border/60 bg-white/90 shadow-xs dark:bg-zinc-900" />
            <div className="absolute h-10 w-10 translate-x-3 rotate-6 rounded border border-border/60 bg-white/90 shadow-xs dark:bg-zinc-900" />
            <div className="relative flex h-11 w-10 flex-col gap-1 rounded border border-border/80 bg-white p-1.5 shadow-sm dark:bg-zinc-800">
              <span className="h-1 w-full rounded bg-rose-300/80" />
              <span className="h-1 w-5 rounded bg-muted-foreground/30" />
              <span className="h-1 w-6 rounded bg-muted-foreground/25" />
            </div>
          </div>
        ),
      });
    }

    return out;
  }, [addTab, t, workspaceTitle]);

  const trajectoryItem = useMemo(
    () =>
      addTab?.onOpenTrajectory
        ? {
            label: t("project.dock.trajectory", "运行轨迹"),
            shortcut: "R",
            disabled: addTab.trajectoryDisabled,
            hint: addTab.trajectoryDisabledHint,
            onClick: addTab.onOpenTrajectory,
          }
        : null,
    [addTab, t],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey
      )
        return;
      if (isEditableFocused(e.target)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        return;
      }
      const key = e.key.toUpperCase();
      const matched = cards.find((c) => c.shortcut === key && !c.disabled);
      if (matched) {
        e.preventDefault();
        matched.onClick();
        return;
      }
      if (
        trajectoryItem &&
        key === trajectoryItem.shortcut &&
        !trajectoryItem.disabled
      ) {
        e.preventDefault();
        trajectoryItem.onClick();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cards, trajectoryItem]);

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
                <div className="h-18 w-full overflow-hidden rounded-lg bg-muted/50 p-1.5">
                  {item.preview}
                </div>
                <div className="flex w-full items-center gap-1.5 px-1 pt-2 pb-1">
                  <span className="text-muted-foreground group-hover:enabled:text-foreground">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                    {item.label}
                  </span>
                  <kbd className="shrink-0 font-sans text-[10px] text-muted-foreground/70">
                    {item.shortcut}
                  </kbd>
                </div>
              </button>
            ))}
          </div>

          {trajectoryItem && (
            <button
              type="button"
              disabled={trajectoryItem.disabled}
              title={trajectoryItem.disabled ? trajectoryItem.hint : undefined}
              onClick={trajectoryItem.onClick}
              className="mt-2.5 flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-border/70 bg-card/60 px-3 py-2 text-left text-xs transition-colors hover:enabled:border-border hover:enabled:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Activity className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {trajectoryItem.label}
              </span>
              <kbd className="shrink-0 font-sans text-[10px] text-muted-foreground/70">
                {trajectoryItem.shortcut}
              </kbd>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
