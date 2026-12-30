import React, { useMemo } from "react";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@octop/ui";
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

type AddTabMenuEntry =
  | { type: "divider"; key: string }
  | {
      type: "item";
      key: AddTabKey;
      label: string;
      icon: React.ReactNode;
      disabled?: boolean;
      title?: string;
      extra?: React.ReactNode;
      onSelect: () => void;
    };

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

  const items: AddTabMenuEntry[] = useMemo(() => {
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
      const topGroup: AddTabMenuEntry[] = [];
      if (addTab.onOpenTerminal) {
        topGroup.push({
          type: "item",
          key: "terminal",
          label: t("chat.dockTerminalTitle", "终端"),
          icon: <Terminal size={14} />,
          extra: extraFor("terminal"),
          onSelect: addTab.onOpenTerminal,
        });
      }
      if (addTab.onOpenBrowser) {
        topGroup.push({
          type: "item",
          key: "browser",
          label: t("project.dock.browser", "浏览器"),
          icon: <Globe size={14} />,
          extra: extraFor("browser"),
          onSelect: addTab.onOpenBrowser,
        });
      }

      const bottomGroup: AddTabMenuEntry[] = [];
      if (addTab.onOpenWorkspace) {
        bottomGroup.push({
          type: "item",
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
          onSelect: addTab.onOpenWorkspace,
        });
      }
      if (addTab.onOpenGit) {
        bottomGroup.push({
          type: "item",
          key: "git",
          label: t("project.dock.git", "Git"),
          icon: <GitBranch size={14} />,
          extra: extraFor("git"),
          onSelect: addTab.onOpenGit,
        });
      }
      if (addTab.onOpenFiles) {
        bottomGroup.push({
          type: "item",
          key: "files",
          label: t("chat.dockFileList", "制品"),
          icon: <FilePen size={14} />,
          extra: extraFor("files"),
          onSelect: addTab.onOpenFiles,
        });
      }
      if (addTab.onOpenTrajectory) {
        bottomGroup.push({
          type: "item",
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
          onSelect: addTab.onOpenTrajectory,
        });
      }

      if (topGroup.length > 0 && bottomGroup.length > 0) {
        return [
          ...topGroup,
          { type: "divider", key: "divider" },
          ...bottomGroup,
        ];
      }
      return [...topGroup, ...bottomGroup];
    }

    const next: AddTabMenuEntry[] = [];
    if (addTab.onOpenWorkspace) {
      next.push({
        type: "item",
        key: "workspace",
        label: t("chat.openWorkspace", "工作区"),
        icon: <FolderOpen size={14} />,
        disabled: addTab.workspaceDisabled,
        title: addTab.workspaceDisabled
          ? addTab.workspaceDisabledHint
          : undefined,
        extra: extraFor("workspace"),
        onSelect: addTab.onOpenWorkspace,
      });
    }
    if (addTab.onOpenFiles) {
      next.push({
        type: "item",
        key: "files",
        label: t("chat.dockFileList", "制品"),
        icon: <FilePen size={14} />,
        extra: extraFor("files"),
        onSelect: addTab.onOpenFiles,
      });
    }
    if (addTab.onOpenTrajectory) {
      next.push({
        type: "item",
        key: "trajectory",
        label: t("chat.openTrajectory", "运行轨迹"),
        icon: <Activity size={14} />,
        disabled: addTab.trajectoryDisabled,
        title: addTab.trajectoryDisabled
          ? addTab.trajectoryDisabledHint
          : undefined,
        extra: extraFor("trajectory"),
        onSelect: addTab.onOpenTrajectory,
      });
    }
    if (addTab.onOpenBrowser) {
      next.push({
        type: "item",
        key: "browser",
        label: t("chat.remoteBrowserTitle", "远程浏览器"),
        icon: <Globe size={14} />,
        extra: extraFor("browser"),
        onSelect: addTab.onOpenBrowser,
      });
    }
    if (addTab.onOpenTerminal) {
      next.push({
        type: "item",
        key: "terminal",
        label: t("chat.dockTerminalTitle", "终端"),
        icon: <Terminal size={14} />,
        extra: extraFor("terminal"),
        onSelect: addTab.onOpenTerminal,
      });
    }
    if (addTab.onOpenGit) {
      next.push({
        type: "item",
        key: "git",
        label: t("git.title", "Git 变更"),
        icon: <GitBranch size={14} />,
        extra: extraFor("git"),
        onSelect: addTab.onOpenGit,
      });
    }
    return next;
  }, [addTab, openTabs, projectFramed, t]);

  if (!items.length) return null;

  const label = t("chat.dockAddTab", "添加面板");

  return (
    <TooltipProvider delay={200}>
      <Menu open={menuOpen} onOpenChange={onMenuOpenChange} modal={false}>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <button
                    type="button"
                    className="ml-0.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 leading-none text-muted-foreground hover:bg-accent hover:text-foreground"
                    aria-label={label}
                  >
                    <Plus size={14} strokeWidth={2} />
                  </button>
                }
              />
            }
          />
          <TooltipContent side="bottom">{label}</TooltipContent>
        </Tooltip>
        <MenuContent
          align="start"
          side="bottom"
          className="min-w-44"
          style={
            mode === "popup"
              ? ({
                  "--octop-popup-z-index": CHAT_DOCK_POPUP_MENU_Z,
                } as React.CSSProperties)
              : undefined
          }
        >
          {items.map((entry) =>
            entry.type === "divider" ? (
              <MenuSeparator key={entry.key} />
            ) : (
              <MenuItem
                key={entry.key}
                disabled={entry.disabled}
                title={entry.title}
                onClick={() => {
                  if (entry.disabled) return;
                  entry.onSelect();
                }}
              >
                <span className="flex shrink-0 items-center [&_svg]:size-4">
                  {entry.icon}
                </span>
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                {entry.extra ? (
                  <span className="ml-2 flex shrink-0 items-center">
                    {entry.extra}
                  </span>
                ) : null}
              </MenuItem>
            ),
          )}
        </MenuContent>
      </Menu>
    </TooltipProvider>
  );
};
