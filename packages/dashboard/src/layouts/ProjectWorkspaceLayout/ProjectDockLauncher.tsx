import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@octop/ui";
import {
  Activity,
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
  isMobile?: boolean;
  onClose: () => void;
}

interface LauncherCardItem {
  key: string;
  label: string;
  description: string;
  icon: ReactNode;
  disabled?: boolean;
  hint?: string;
  onClick: () => void;
}

export function ProjectDockLauncher({
  addTab,
  isMobile = false,
  onClose,
}: ProjectDockLauncherProps) {
  const { t } = useTranslation();

  const items: LauncherCardItem[] = [];
  if (addTab?.onOpenWorkspace) {
    items.push({
      key: "workspace",
      label: t("project.dock.files", "工作区文件"),
      description: t("project.dock.filesDesc", "浏览与编辑项目文件"),
      icon: <FolderOpen className="size-4" />,
      disabled: addTab.workspaceDisabled,
      hint: addTab.workspaceDisabledHint,
      onClick: addTab.onOpenWorkspace,
    });
  }
  if (addTab?.onOpenGit) {
    items.push({
      key: "git",
      label: t("project.dock.git", "Git 变更审查"),
      description: t("project.dock.gitDesc", "查看工作区 diff 与提交历史"),
      icon: <GitBranch className="size-4" />,
      onClick: addTab.onOpenGit,
    });
  }
  if (addTab?.onOpenTerminal) {
    items.push({
      key: "terminal",
      label: t("project.dock.terminal", "终端"),
      description: t("project.dock.terminalDesc", "在当前目录打开 Shell 会话"),
      icon: <Terminal className="size-4" />,
      onClick: addTab.onOpenTerminal,
    });
  }
  if (addTab?.onOpenBrowser) {
    items.push({
      key: "browser",
      label: t("project.dock.browser", "浏览器"),
      description: t("project.dock.browserDesc", "查看并接管远程浏览器画面"),
      icon: <Globe className="size-4" />,
      onClick: addTab.onOpenBrowser,
    });
  }
  if (addTab?.onOpenTrajectory) {
    items.push({
      key: "trajectory",
      label: t("project.dock.trajectory", "运行轨迹"),
      description: t("project.dock.trajectoryDesc", "检视当前对话的执行链路"),
      icon: <Activity className="size-4" />,
      disabled: addTab.trajectoryDisabled,
      hint: addTab.trajectoryDisabledHint,
      onClick: addTab.onOpenTrajectory,
    });
  }

  return (
    <div
      data-testid="project-dock-launcher"
      className="flex h-full min-h-0 w-full flex-col bg-background"
    >
      <div
        className={`flex h-11 shrink-0 items-center justify-end px-3 ${
          !isMobile ? DESKTOP_DRAG_REGION_CLASS : ""
        }`}
        style={
          !isMobile ? { paddingInlineEnd: chromeEndPadValue(12) } : undefined
        }
      >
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

      <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 pb-10">
        <div className="w-full max-w-75">
          <h2 className="m-0 text-center text-base font-semibold text-foreground">
            {t("project.dock.openTabTitle", "打开标签页")}
          </h2>
          <p className="mt-1.5 mb-5 text-center text-xs text-muted-foreground">
            {t(
              "project.dock.openTabSubtitle",
              "选择要在侧边面板中打开的工具。",
            )}
          </p>

          <div className="flex flex-col gap-2">
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                disabled={item.disabled}
                title={item.disabled ? item.hint : undefined}
                onClick={item.onClick}
                className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border/70 bg-card/60 px-3.5 py-2.5 text-left transition-colors hover:enabled:border-border hover:enabled:bg-accent/70 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-foreground">
                    {item.label}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {item.description}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
