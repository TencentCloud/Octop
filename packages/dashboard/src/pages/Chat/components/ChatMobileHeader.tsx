import type { ReactNode } from "react";
import { FilePen, FolderOpen, Globe, Link2, PanelLeftOpen } from "lucide-react";
import { OPEN_PROJECT_SIDEBAR_EVENT } from "@/layouts/chatHistoryRail";
import SessionShareMark from "./SessionShareMark";
import TeamChatBadge from "./TeamChatBadge";
import RemoteExpertHint from "./RemoteExpertHint";
import type { ChatPageViewProps } from "../ChatPageView";

export function ChatMobileHeader({
  outer,
  findSlot,
}: {
  outer: ChatPageViewProps;
  findSlot?: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between px-2 py-1">
      <button
        className={outer.MOBILE_MENU_BTN_CLASS}
        onClick={() => {
          if (outer.isProjectLayout) {
            window.dispatchEvent(new Event(OPEN_PROJECT_SIDEBAR_EVENT));
            return;
          }
          outer.setSidebarOpen(!outer.sidebarOpen);
        }}
        title={outer.t("nav.chatHistory") || "会话列表"}
      >
        <PanelLeftOpen size={18} strokeWidth={1.8} />
      </button>
      {outer.activeSessionTitle && (
        <div
          className="flex min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden px-1 py-0 text-center text-sm font-semibold text-foreground"
          title={outer.activeSessionTitle}
        >
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
            {outer.activeSessionTitle}
          </span>
          <SessionShareMark
            contributed={outer.activeSession?.contributed}
            owned={outer.activeSession?.owned}
          />
          <TeamChatBadge show={outer.isTeamChat} />
          <RemoteExpertHint agent={outer.activeAgent} />
        </div>
      )}
      {findSlot}
      {outer.shareLinks &&
      outer.activeSession &&
      outer.activeSession?.owned !== false &&
      outer.resolvedAgentId ? (
        <button
          type="button"
          className={outer.MOBILE_MENU_BTN_CLASS}
          onClick={() =>
            outer.activeSession &&
            outer.openShare(outer.activeSession.threadId, outer.resolvedAgentId)
          }
          title={outer.t("chat.publicShare.action", "分享链接")}
          aria-label={outer.t("chat.publicShare.action", "分享链接")}
        >
          <Link2 size={18} strokeWidth={1.8} />
        </button>
      ) : null}
      {outer.resolvedAgentId && !outer.sharedExpertViewer && (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            className={outer.MOBILE_MENU_BTN_CLASS}
            onClick={() => outer.setAgentProfileOpen(true)}
            title={outer.profileOpenLabel}
            aria-label={outer.profileOpenLabel}
          >
            <outer.ProfileIcon size={18} strokeWidth={1.8} />
          </button>
          <button
            className={outer.MOBILE_MENU_BTN_CLASS}
            onClick={outer.toggleWorkspacePanel}
            disabled={!outer.agentChatReady}
            title={
              outer.agentChatReady
                ? outer.t("chat.openWorkspace", "工作区")
                : outer.t("workspace.requiresRunning")
            }
            aria-label={outer.t("chat.openWorkspace", "工作区")}
          >
            <FolderOpen size={18} strokeWidth={1.8} />
          </button>
          <button
            className={outer.MOBILE_MENU_BTN_CLASS}
            onClick={() => void outer.handleToggleBrowserPanel()}
            title={outer.t("chat.openBrowser")}
            aria-label={outer.t("chat.openBrowser")}
          >
            <Globe size={18} strokeWidth={1.8} />
          </button>
          {!outer.sharedExpertViewer && outer.panelFilePaths.length > 0 && (
            <button
              className={outer.MOBILE_MENU_BTN_CLASS}
              onClick={() => outer.openFileList()}
              title={outer.t("chat.modifiedFiles", {
                count: outer.panelFilePaths.length,
                defaultValue: "已修改文件（{{count}}）",
              })}
              aria-label={outer.t("chat.modifiedFiles", {
                count: outer.panelFilePaths.length,
                defaultValue: "已修改文件（{{count}}）",
              })}
            >
              <FilePen size={18} strokeWidth={1.8} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
