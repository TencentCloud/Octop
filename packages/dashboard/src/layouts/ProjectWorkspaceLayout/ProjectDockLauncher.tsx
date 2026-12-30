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
  ArtifactsIllustration,
  BrowserIllustration,
  FilesIllustration,
  GitIllustration,
  TerminalIllustration,
  TrajectoryIllustration,
} from "./ProjectDockIllustrations";
import { useWorkspaceGitStatus } from "./useWorkspaceGitStatus";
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
  illustration: ReactNode;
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
  const changedFile = gitStatus?.files?.find(
    (file) => file.status !== "deleted",
  );
  const changedFileName = changedFile?.path.split("/").filter(Boolean).pop();

  const cards = useMemo<LauncherCardItem[]>(() => {
    const out: LauncherCardItem[] = [];

    if (addTab?.onOpenTerminal) {
      out.push({
        key: "terminal",
        label: t("project.dock.terminal", "终端"),
        onClick: addTab.onOpenTerminal,
        icon: <Terminal className="size-3.5" />,
        illustration: (
          <TerminalIllustration projectName={workspaceTitle?.trim()} />
        ),
      });
    }

    if (addTab?.onOpenBrowser) {
      out.push({
        key: "browser",
        label: t("project.dock.browser", "浏览器"),
        onClick: addTab.onOpenBrowser,
        icon: <Globe className="size-3.5" />,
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
        icon: <FolderOpen className="size-3.5" />,
        illustration: <FilesIllustration fileName={changedFileName} />,
      });
    }

    if (addTab?.onOpenGit) {
      out.push({
        key: "git",
        label: t("project.dock.git", "Git"),
        onClick: addTab.onOpenGit,
        icon: <GitBranch className="size-3.5" />,
        illustration: (
          <GitIllustration
            branch={gitStatus?.branch}
            added={gitStatus?.added}
            removed={gitStatus?.removed}
          />
        ),
      });
    }

    if (addTab?.onOpenFiles) {
      out.push({
        key: "files",
        label: t("project.dock.artifacts", "制品"),
        onClick: addTab.onOpenFiles,
        icon: <FilePen className="size-3.5" />,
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
        icon: <Activity className="size-3.5" />,
        illustration: <TrajectoryIllustration />,
      });
    }

    return out;
  }, [
    addTab,
    changedFileName,
    gitStatus?.added,
    gitStatus?.branch,
    gitStatus?.removed,
    t,
    workspaceTitle,
  ]);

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
                className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border/60 bg-card text-left transition-colors hover:enabled:border-border-strong hover:enabled:bg-accent/40 disabled:cursor-not-allowed dark:border-white/8"
              >
                <div
                  aria-hidden="true"
                  className="w-full group-disabled:opacity-55 group-disabled:grayscale"
                >
                  {item.illustration}
                </div>
                <div className="flex h-10 w-full items-center gap-2 px-3">
                  <span className="shrink-0 text-muted-foreground transition-colors group-enabled:group-hover:text-foreground">
                    {item.icon}
                  </span>
                  <span className="shrink-0 text-xs font-medium text-foreground group-disabled:text-muted-foreground">
                    {item.label}
                  </span>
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
