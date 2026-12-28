import { Activity, FilePen, FolderOpen, Globe, Terminal } from "lucide-react";
import { Tooltip, cn } from "@octop/ui";
import PwaInstallPrompt from "@/components/PwaInstallPrompt";
import type { ChatPageViewProps } from "../ChatPageView";

export function ChatFloatingRail({ outer }: { outer: ChatPageViewProps }) {
  return (
    <div className="box-border absolute top-1/2 right-0 z-5 flex -translate-y-1/2 flex-col items-center gap-3 py-10 pr-3.5 pl-10 opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 max-md:top-auto max-md:right-2.5 max-md:bottom-22 max-md:translate-y-0 max-md:p-0 max-md:opacity-100">
      <PwaInstallPrompt appearance="chatFloat" />
      {outer.resolvedAgentId && !outer.sharedExpertViewer && (
        <>
          <Tooltip
            title={outer.profileOpenLabel}
            mouseEnterDelay={0.35}
            placement="left"
          >
            <span className={outer.FLOAT_WRAP_CLASS}>
              <button
                type="button"
                className={outer.FLOAT_BTN_BASE_CLASS}
                onClick={() => outer.setAgentProfileOpen(true)}
                aria-label={outer.profileOpenLabel}
              >
                <outer.ProfileIcon size={20} strokeWidth={2.1} />
              </button>
            </span>
          </Tooltip>
          <Tooltip
            title={
              outer.agentChatReady
                ? outer.t("chat.openWorkspace", "工作区")
                : outer.t("workspace.requiresRunning")
            }
            mouseEnterDelay={0.35}
            placement="left"
          >
            <span className={outer.FLOAT_WRAP_NARROW_HIDE_CLASS}>
              <button
                type="button"
                className={outer.FLOAT_BTN_BASE_CLASS}
                disabled={!outer.agentChatReady}
                onClick={outer.toggleWorkspacePanel}
                aria-label={outer.t("chat.openWorkspace", "工作区")}
              >
                <FolderOpen size={20} strokeWidth={2.1} />
              </button>
            </span>
          </Tooltip>
        </>
      )}
      {!outer.sharedExpertViewer && outer.panelFilePaths.length > 0 && (
        <Tooltip
          title={outer.t("chat.modifiedFiles", {
            count: outer.panelFilePaths.length,
            defaultValue: "已修改文件（{{count}}）",
          })}
          mouseEnterDelay={0.35}
          placement="left"
        >
          <span className={outer.FLOAT_WRAP_NARROW_HIDE_CLASS}>
            <button
              type="button"
              className={outer.FLOAT_BTN_BASE_CLASS}
              onClick={() => outer.openFileList()}
              aria-label={outer.t("chat.modifiedFiles", {
                count: outer.panelFilePaths.length,
                defaultValue: "已修改文件（{{count}}）",
              })}
            >
              <FilePen size={20} strokeWidth={2.1} />
            </button>
            {outer.panelFilePaths.length > 1 && (
              <span className="pointer-events-none absolute -top-1.5 -right-1.5 h-4.5 min-w-4.5 rounded-full bg-primary px-1.5 text-center text-[11px] leading-4.5 font-bold text-primary-foreground ring-2 ring-background">
                {outer.panelFilePaths.length > 99
                  ? "99+"
                  : outer.panelFilePaths.length}
              </span>
            )}
          </span>
        </Tooltip>
      )}
      {outer.canTerminal && (
        <Tooltip
          title={outer.t("chat.openTerminal", "打开终端")}
          mouseEnterDelay={0.35}
          placement="left"
        >
          <span className={outer.FLOAT_WRAP_NARROW_HIDE_CLASS}>
            <button
              type="button"
              className={outer.FLOAT_BTN_BASE_CLASS}
              onClick={outer.toggleTerminalPanel}
              aria-label={outer.t("chat.openTerminal", "打开终端")}
            >
              <Terminal size={20} strokeWidth={2.1} />
            </button>
          </span>
        </Tooltip>
      )}
      {outer.trajectoryEnabled && (
        <Tooltip
          title={
            !outer.agentChatReady
              ? outer.t("workspace.requiresRunning")
              : !outer.activeThreadId
                ? outer.t(
                    "chat.trajectorySelectSession",
                    "Select a session to view trajectory",
                  )
                : outer.t("chat.openTrajectory", "运行轨迹")
          }
          mouseEnterDelay={0.35}
          placement="left"
        >
          <span className={outer.FLOAT_WRAP_CLASS}>
            <button
              type="button"
              className={outer.FLOAT_BTN_BASE_CLASS}
              disabled={!outer.activeThreadId || !outer.agentChatReady}
              onClick={outer.toggleTrajectoryPanel}
              aria-label={outer.t("chat.openTrajectory", "运行轨迹")}
            >
              <Activity size={20} strokeWidth={2.1} />
            </button>
          </span>
        </Tooltip>
      )}
      <Tooltip
        title={
          outer.browserSessionId
            ? outer.t("browserWorkspace.browserStatusActive", {
                owner:
                  outer.browserControlOwner === "agent"
                    ? outer.t("browserWorkspace.agentControl")
                    : outer.t("browserWorkspace.userTakeover"),
              })
            : outer.t("browserWorkspace.browserStatusIdle")
        }
        mouseEnterDelay={0.35}
        placement="left"
      >
        <span className={outer.FLOAT_WRAP_CLASS}>
          <button
            type="button"
            className={cn(
              outer.FLOAT_BTN_BASE_CLASS,
              "relative text-muted-foreground",
              outer.browserSessionId &&
                "border-primary bg-primary/5 text-foreground",
              outer.browserSessionId &&
                (outer.browserSessionState === "awaiting_user_auth" ||
                  outer.browserSessionState === "authenticating") &&
                "animate-[chatBrowserAuthPulse_2s_ease-in-out_infinite] border-[#faad14] text-[#faad14]",
              outer.browserSessionId &&
                outer.browserControlOwner === "user" &&
                "animate-[chatBrowserTakeoverPulse_1.2s_ease-in-out_infinite] border-[#fa8c16] bg-[rgba(250,140,22,0.1)] text-[#fa8c16] shadow-[0_0_12px_rgba(250,140,22,0.4)] hover:bg-[rgba(250,140,22,0.15)] hover:shadow-[0_0_20px_rgba(250,140,22,0.5)]",
            )}
            onClick={() => void outer.handleToggleBrowserPanel()}
            aria-label={outer.t("chat.openBrowser")}
          >
            <Globe size={20} strokeWidth={2.1} />
            {outer.browserSessionId && (
              <span
                className={cn(
                  "absolute top-2 right-2 size-2.25 rounded-full border-[1.5px] border-background",
                  outer.browserControlOwner === "agent" && "bg-[#52c41a]",
                  outer.browserControlOwner === "user" &&
                    "animate-[chatBrowserUserDotPulse_1.2s_ease-in-out_infinite] bg-[#faad14]",
                )}
              />
            )}
          </button>
        </span>
      </Tooltip>
    </div>
  );
}
