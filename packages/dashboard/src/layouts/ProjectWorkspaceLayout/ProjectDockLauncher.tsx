import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Tooltip, cn } from "@octop/ui";
import { Maximize2, Minimize2, PanelRight } from "lucide-react";
import {
  DockAddTabButton,
  type ChatDockAddTabHandlers,
} from "../../pages/Chat/components/ChatDockAddTabButton";
import {
  ArtifactsIllustration,
  BrowserIllustration,
  FilesIllustration,
  GitIllustration,
  TerminalIllustration,
  TrajectoryIllustration,
} from "./ProjectDockIllustrations";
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
  illustration: ReactNode;
  /** Quiet live detail beside the label; decorative, hidden from the name. */
  meta?: string;
  /** Kept visible when `meta` truncates in a narrow dock. */
  metaCount?: number;
  disabled?: boolean;
  hint?: string;
  onClick: () => void;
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

    if (addTab?.onOpenTerminal) {
      out.push({
        key: "terminal",
        label: t("project.dock.terminal", "终端"),
        onClick: addTab.onOpenTerminal,
        illustration: <TerminalIllustration />,
        meta: workspaceTitle?.trim() || undefined,
      });
    }

    if (addTab?.onOpenBrowser) {
      out.push({
        key: "browser",
        label: t("project.dock.browser", "浏览器"),
        onClick: addTab.onOpenBrowser,
        illustration: <BrowserIllustration />,
      });
    }

    if (addTab?.onOpenWorkspace) {
      out.push({
        key: "workspace",
        label: t("project.dock.files", "文件"),
        disabled: addTab.workspaceDisabled,
        hint: addTab.workspaceDisabledHint,
        onClick: addTab.onOpenWorkspace,
        illustration: <FilesIllustration />,
      });
    }

    if (addTab?.onOpenGit) {
      out.push({
        key: "git",
        label: t("project.dock.git", "Git"),
        onClick: addTab.onOpenGit,
        illustration: <GitIllustration />,
        meta: gitStatus?.branch || undefined,
        metaCount: changeCount,
      });
    }

    if (addTab?.onOpenFiles) {
      out.push({
        key: "files",
        label: t("project.dock.artifacts", "制品"),
        onClick: addTab.onOpenFiles,
        illustration: <ArtifactsIllustration />,
      });
    }

    if (addTab?.onOpenTrajectory) {
      out.push({
        key: "trajectory",
        label: t("project.dock.trajectory", "运行轨迹"),
        disabled: addTab.trajectoryDisabled,
        hint: addTab.trajectoryDisabledHint,
        onClick: addTab.onOpenTrajectory,
        illustration: <TrajectoryIllustration />,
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
                className="group flex cursor-pointer flex-col rounded-xl border border-border/45 bg-card/60 text-left transition-colors hover:enabled:border-border hover:enabled:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/6 dark:hover:enabled:border-white/12"
              >
                <div
                  aria-hidden="true"
                  className="flex w-full items-center justify-center pt-5 pb-3 transition-transform duration-200 group-enabled:group-hover:-translate-y-0.5 motion-reduce:transition-none"
                >
                  {item.illustration}
                </div>
                <div className="flex w-full items-baseline gap-2 px-3.5 pb-3">
                  <span className="shrink-0 text-xs font-medium text-foreground">
                    {item.label}
                  </span>
                  {item.meta ? (
                    <span
                      aria-hidden="true"
                      className="flex min-w-0 flex-1 justify-end gap-1 text-[11px] text-muted-foreground"
                    >
                      <span className="truncate">{item.meta}</span>
                      {item.metaCount ? (
                        <span className="shrink-0 tabular-nums">
                          · {item.metaCount}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  {item.disabled && item.hint ? (
                    <span className="min-w-0 flex-1 truncate text-right text-[11px] text-muted-foreground">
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
