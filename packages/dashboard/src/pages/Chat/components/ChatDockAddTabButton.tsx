import React, { useCallback, useMemo } from "react";
import { Dropdown, Tooltip, type MenuProps } from "@octop/ui";
import {
  Activity,
  Check,
  FilePen,
  FolderOpen,
  GitBranch,
  Globe,
  Plus,
  Terminal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PanelMode } from "@/components/BrowserWorkspace";
import { CHAT_DOCK_POPUP_MENU_Z } from "@/components/BrowserWorkspace/ChatDockPanelShell";
import type { DockTab } from "../hooks/useChatDockPanel";

export type ChatDockAddTabHandlers = {
  onOpenWorkspace?: () => void;
  onOpenBrowser?: () => void;
  onOpenTerminal?: () => void;
  onOpenFiles?: () => void;
  onOpenGit?: () => void;
  onOpenTrajectory?: () => void;
  workspaceDisabled?: boolean;
  workspaceDisabledHint?: string;
  trajectoryDisabled?: boolean;
  trajectoryDisabledHint?: string;
};

type AddTabKey =
  | "workspace"
  | "files"
  | "trajectory"
  | "browser"
  | "terminal"
  | "git";

function hasOpenKind(tabs: readonly DockTab[], kind: DockTab["kind"]): boolean {
  return tabs.some((tab) => tab.kind === kind);
}

/** Title-bar + control: open dock tabs that the float rail normally exposes. */
export const DockAddTabButton: React.FC<{
  mode: PanelMode;
  addTab: ChatDockAddTabHandlers;
  openTabs: readonly DockTab[];
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  projectFramed?: boolean;
}> = ({
  mode,
  addTab,
  openTabs,
  menuOpen,
  onMenuOpenChange,
  projectFramed = false,
}) => {
  const { t } = useTranslation();

  const items: MenuProps["items"] = useMemo(() => {
    const extraFor = (
      kind: DockTab["kind"],
      disabled?: boolean,
      hint?: string,
    ) => {
      if (projectFramed) {
        if (hasOpenKind(openTabs, kind)) {
          return (
            <span className="text-[11px] text-muted-foreground">
              {t("project.dock.alreadyOpen", "已打开")}
            </span>
          );
        }
        if (disabled && hint) {
          return (
            <span className="text-[11px] text-muted-foreground">{hint}</span>
          );
        }
        return undefined;
      }
      return hasOpenKind(openTabs, kind) ? <Check size={14} /> : undefined;
    };

    if (projectFramed) {
      const topGroup: NonNullable<MenuProps["items"]> = [];
      if (addTab.onOpenTerminal) {
        topGroup.push({
          key: "terminal",
          label: t("chat.dockTerminalTitle", "终端"),
          icon: <Terminal size={14} />,
          extra: extraFor("terminal"),
        });
      }
      if (addTab.onOpenBrowser) {
        topGroup.push({
          key: "browser",
          label: t("project.dock.browser", "浏览器"),
          icon: <Globe size={14} />,
          extra: extraFor("browser"),
        });
      }

      const bottomGroup: NonNullable<MenuProps["items"]> = [];
      if (addTab.onOpenWorkspace) {
        bottomGroup.push({
          key: "workspace",
          label: t("project.dock.files", "文件"),
          icon: <FolderOpen size={14} />,
          disabled: addTab.workspaceDisabled,
          title: addTab.workspaceDisabled
            ? addTab.workspaceDisabledHint
            : undefined,
          extra: extraFor(
            "workspace",
            addTab.workspaceDisabled,
            addTab.workspaceDisabledHint,
          ),
        });
      }
      if (addTab.onOpenGit) {
        bottomGroup.push({
          key: "git",
          label: t("project.dock.git", "Git"),
          icon: <GitBranch size={14} />,
          extra: extraFor("git"),
        });
      }
      if (addTab.onOpenFiles) {
        bottomGroup.push({
          key: "files",
          label: t("chat.dockFileList", "制品"),
          icon: <FilePen size={14} />,
          extra: extraFor("files"),
        });
      }
      if (addTab.onOpenTrajectory) {
        bottomGroup.push({
          key: "trajectory",
          label: t("chat.openTrajectory", "运行轨迹"),
          icon: <Activity size={14} />,
          disabled: addTab.trajectoryDisabled,
          title: addTab.trajectoryDisabled
            ? addTab.trajectoryDisabledHint
            : undefined,
          extra: extraFor(
            "trajectory",
            addTab.trajectoryDisabled,
            addTab.trajectoryDisabledHint,
          ),
        });
      }

      if (topGroup.length > 0 && bottomGroup.length > 0) {
        return [...topGroup, { type: "divider" }, ...bottomGroup];
      }
      return [...topGroup, ...bottomGroup];
    }

    const next: NonNullable<MenuProps["items"]> = [];
    if (addTab.onOpenWorkspace) {
      next.push({
        key: "workspace",
        label: t("chat.openWorkspace", "工作区"),
        icon: <FolderOpen size={14} />,
        disabled: addTab.workspaceDisabled,
        title: addTab.workspaceDisabled
          ? addTab.workspaceDisabledHint
          : undefined,
        extra: extraFor("workspace"),
      });
    }
    if (addTab.onOpenFiles) {
      next.push({
        key: "files",
        label: t("chat.dockFileList", "制品"),
        icon: <FilePen size={14} />,
        extra: extraFor("files"),
      });
    }
    if (addTab.onOpenTrajectory) {
      next.push({
        key: "trajectory",
        label: t("chat.openTrajectory", "运行轨迹"),
        icon: <Activity size={14} />,
        disabled: addTab.trajectoryDisabled,
        title: addTab.trajectoryDisabled
          ? addTab.trajectoryDisabledHint
          : undefined,
        extra: extraFor("trajectory"),
      });
    }
    if (addTab.onOpenBrowser) {
      next.push({
        key: "browser",
        label: t("chat.remoteBrowserTitle", "远程浏览器"),
        icon: <Globe size={14} />,
        extra: extraFor("browser"),
      });
    }
    if (addTab.onOpenTerminal) {
      next.push({
        key: "terminal",
        label: t("chat.dockTerminalTitle", "终端"),
        icon: <Terminal size={14} />,
        extra: extraFor("terminal"),
      });
    }
    if (addTab.onOpenGit) {
      next.push({
        key: "git",
        label: t("git.title", "Git 变更"),
        icon: <GitBranch size={14} />,
        extra: extraFor("git"),
      });
    }
    return next;
  }, [addTab, openTabs, projectFramed, t]);

  const onClick = useCallback<NonNullable<MenuProps["onClick"]>>(
    ({ key }) => {
      const openers: Record<AddTabKey, (() => void) | undefined> = {
        workspace: addTab.onOpenWorkspace,
        files: addTab.onOpenFiles,
        trajectory: addTab.onOpenTrajectory,
        browser: addTab.onOpenBrowser,
        terminal: addTab.onOpenTerminal,
        git: addTab.onOpenGit,
      };
      openers[key as AddTabKey]?.();
    },
    [addTab],
  );

  if (!items?.length) return null;

  const label = t("chat.dockAddTab", "添加面板");

  return (
    <Dropdown
      menu={{ items, onClick }}
      trigger={["click"]}
      placement="bottomLeft"
      getPopupContainer={() => document.body}
      open={menuOpen}
      onOpenChange={onMenuOpenChange}
      overlayStyle={
        mode === "popup" ? { zIndex: CHAT_DOCK_POPUP_MENU_Z } : undefined
      }
    >
      <Tooltip title={label}>
        <button
          type="button"
          className="ml-0.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 leading-none text-muted-foreground hover:bg-accent hover:text-foreground"
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
        >
          <Plus size={14} strokeWidth={2} />
        </button>
      </Tooltip>
    </Dropdown>
  );
};
