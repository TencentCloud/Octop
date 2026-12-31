import { useCallback, useEffect, useEffectEvent, useMemo, useRef } from "react";
import type { TFunction } from "i18next";
import type { NavigateFunction, SetURLSearchParams } from "react-router-dom";
import type { OctopAgent } from "@/context/AgentContext";
import { browserApi } from "@/api/modules/browser";
import { isUngroupedRuntimeId } from "@/api/modules/workspaces";
import { useBrowserSessionState } from "@/hooks/useBrowserSessionState";
import { showConfirmModal } from "@/utils/confirmModal";
import { setPluginUiDockHandlers } from "@/plugins/toolRenderers";
import {
  WORKSPACE_OPEN_DOCK_EVENT,
  type OpenWorkspaceDockDetail,
} from "@/layouts/ProjectWorkspaceLayout/types";
import type { ChatMessage } from "./useChat";
import type { Session } from "./useSessions";
import * as chatStore from "./chatStore";
import { useChatDockPanel } from "./useChatDockPanel";
import { useBrowserToolDetection } from "./useBrowserToolDetection";
import { listDockFilePathsForTree } from "../utils/dockFilePath";
import {
  shouldJumpToChromeInstall,
  WORKBENCH_BROWSER_PATH,
} from "../utils/chromeInstallGate";
import { isBrowserToolName } from "../constants";
import type { ChatDockAddTabHandlers } from "../components/ChatDockPanel";
import { dockTabIdForToolCall } from "../ChatToolDockContext";

interface UseChatBrowserDockParams {
  threadId: string | undefined;
  activeThreadId: string | null;
  resolvedAgentId: string | null | undefined;
  activeAgent: OctopAgent | null;
  agents: OctopAgent[];
  agentChatReady: boolean;
  trajectoryEnabled: boolean;
  sharedExpertViewer: boolean;
  canTerminal: boolean;
  isMobile: boolean;
  isProjectLayout?: boolean;
  effectiveWorkspaceId: string | null;
  queryDockParam: string | null;
  messages: ChatMessage[];
  sessions: Session[];
  setDraftWorkspaceId: (workspaceId: string | null) => void;
  setSearchParams: SetURLSearchParams;
  navigate: NavigateFunction;
  t: TFunction;
}

export function useChatBrowserDock({
  threadId,
  activeThreadId,
  resolvedAgentId,
  activeAgent,
  agents,
  agentChatReady,
  trajectoryEnabled,
  sharedExpertViewer,
  canTerminal,
  isMobile,
  isProjectLayout = false,
  effectiveWorkspaceId,
  queryDockParam,
  messages,
  sessions,
  setDraftWorkspaceId,
  setSearchParams,
  navigate,
  t,
}: UseChatBrowserDockParams) {
  const { hasBrowserTool, setHasBrowserTool } = useBrowserToolDetection(
    activeThreadId,
    messages,
  );

  const {
    sessionId: browserSessionId,
    state: browserSessionState,
    controlOwner: browserControlOwner,
    environment: browserEnvironment,
    refresh: refreshBrowserSession,
  } = useBrowserSessionState(
    threadId,
    hasBrowserTool,
    activeAgent?.bridge ? activeAgent.bridge_connection_id : null,
  );

  const onBrowserToolDone = useEffectEvent(() => {
    void refreshBrowserSession();
  });

  useEffect(() => {
    return chatStore.onToolEvent((event) => {
      if (
        event.kind === "toolDone" &&
        event.sessionId === (activeThreadId ?? "") &&
        isBrowserToolName(event.toolName)
      ) {
        onBrowserToolDone();
      }
    });
  }, [activeThreadId]);

  const {
    dockOpen,
    dockMode,
    openTabs,
    activeTabId,
    panelSizes: dockPanelSizes,
    commitPanelSize,
    handleClose: handleDockClose,
    handleModeChange: handleDockModeChange,
    openFileList,
    openFileAt,
    openKnowledgeCitation,
    openWorkspaceTab,
    openBrowserTab,
    openTerminalTab,
    openTrajectoryTab,
    toggleTrajectoryPanel,
    openGitTab,
    openGitHistoryTab,
    openTurnDiffTab,
    toggleBrowserPanel,
    toggleWorkspacePanel,
    toggleSidePanel,
    toggleTerminalPanel,
    openToolUiTab,
    focusToolUiTab,
    closeTab: closeDockTab,
    setActiveTab: setDockActiveTab,
  } = useChatDockPanel(isMobile, resolvedAgentId, {
    allowEmptyOpen: isProjectLayout,
  });

  const chromeCheckInFlightRef = useRef(false);
  const bridgeConnectionId =
    activeAgent?.bridge && activeAgent.bridge_connection_id
      ? activeAgent.bridge_connection_id
      : null;

  const ensureChromeThen = useCallback(
    async (then: () => void) => {
      // A live session means Chrome is already running — skip the probe.
      if (!browserSessionId) {
        if (chromeCheckInFlightRef.current) return;
        chromeCheckInFlightRef.current = true;
        try {
          const env = await browserApi.checkEnvStatus(resolvedAgentId);
          if (shouldJumpToChromeInstall(env)) {
            chromeCheckInFlightRef.current = false;
            // Peer Chromium install is not tunneled — only nudge local install UX.
            if (bridgeConnectionId) {
              showConfirmModal(
                {
                  title: t("browserWorkspace.chromeMissingTitle"),
                  content: t("chat.remoteExpert.manageToast"),
                  okText: t("common.confirm"),
                  cancelText: t("common.cancel"),
                },
                { isMobile },
              );
              return;
            }
            showConfirmModal(
              {
                title: t("browserWorkspace.chromeMissingTitle"),
                content: t("browserWorkspace.chromeMissingJumpToInstall"),
                okText: t("common.confirm"),
                cancelText: t("common.cancel"),
                onOk: () => {
                  navigate(WORKBENCH_BROWSER_PATH);
                },
              },
              { isMobile },
            );
            return;
          }
        } catch {
          // Probe failed — keep the existing open-panel behavior.
        }
        chromeCheckInFlightRef.current = false;
      }
      then();
    },
    [
      browserSessionId,
      bridgeConnectionId,
      isMobile,
      navigate,
      resolvedAgentId,
      t,
    ],
  );

  const handleToggleBrowserPanel = useCallback(() => {
    void ensureChromeThen(toggleBrowserPanel);
  }, [ensureChromeThen, toggleBrowserPanel]);

  const handleOpenBrowserTab = useCallback(() => {
    void ensureChromeThen(openBrowserTab);
  }, [ensureChromeThen, openBrowserTab]);

  useEffect(() => {
    const onOpenDock = (event: Event) => {
      const detail = (event as CustomEvent<OpenWorkspaceDockDetail>).detail;
      if (!detail) return;
      if (detail.workspaceId && !activeThreadId) {
        setDraftWorkspaceId(detail.workspaceId);
      }
      if (detail.tab === "files") openWorkspaceTab();
      else if (detail.tab === "git") openGitTab();
      else if (detail.tab === "gitHistory") openGitHistoryTab();
      else if (detail.tab === "terminal") openTerminalTab();
      else if (detail.tab === "browser") handleOpenBrowserTab();
    };
    window.addEventListener(WORKSPACE_OPEN_DOCK_EVENT, onOpenDock);
    return () =>
      window.removeEventListener(WORKSPACE_OPEN_DOCK_EVENT, onOpenDock);
  }, [
    activeThreadId,
    handleOpenBrowserTab,
    openGitHistoryTab,
    openGitTab,
    openTerminalTab,
    openWorkspaceTab,
    setDraftWorkspaceId,
  ]);

  useEffect(() => {
    if (!queryDockParam) return;
    if (queryDockParam === "files") openWorkspaceTab();
    else if (queryDockParam === "git") openGitTab();
    else if (queryDockParam === "gitHistory") openGitHistoryTab();
    else if (queryDockParam === "terminal") openTerminalTab();
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("dock");
        return next;
      },
      { replace: true },
    );
  }, [
    openGitHistoryTab,
    openGitTab,
    openTerminalTab,
    openWorkspaceTab,
    queryDockParam,
    setSearchParams,
  ]);

  const dockAddTab = useMemo((): ChatDockAddTabHandlers => {
    const isUngroupedOnly =
      isUngroupedRuntimeId(resolvedAgentId) && !effectiveWorkspaceId;
    const handlers: ChatDockAddTabHandlers = {
      onOpenBrowser: handleOpenBrowserTab,
    };
    if (!sharedExpertViewer) {
      handlers.onOpenWorkspace = openWorkspaceTab;
      handlers.workspaceDisabled = isUngroupedOnly
        ? true
        : !agentChatReady && !effectiveWorkspaceId;
      handlers.workspaceDisabledHint = isUngroupedOnly
        ? t("project.picker.noWorkspaceBound", "未关联项目")
        : t("workspace.requiresRunning");
      handlers.onOpenFiles = openFileList;
    }
    if (canTerminal) {
      handlers.onOpenTerminal = openTerminalTab;
    }
    if (!isUngroupedOnly) {
      handlers.onOpenGit = openGitTab;
    }
    if (trajectoryEnabled) {
      handlers.onOpenTrajectory = openTrajectoryTab;
      handlers.trajectoryDisabled = !agentChatReady || !activeThreadId;
      handlers.trajectoryDisabledHint = !agentChatReady
        ? t("workspace.requiresRunning")
        : !activeThreadId
          ? t(
              "chat.trajectorySelectSession",
              "Select a session to view trajectory",
            )
          : undefined;
    }
    return handlers;
  }, [
    activeThreadId,
    agentChatReady,
    canTerminal,
    effectiveWorkspaceId,
    handleOpenBrowserTab,
    openFileList,
    openGitTab,
    openTerminalTab,
    openTrajectoryTab,
    openWorkspaceTab,
    resolvedAgentId,
    sharedExpertViewer,
    t,
    trajectoryEnabled,
  ]);

  const closeToolUiPanel = useCallback(
    (callId: string) => {
      closeDockTab(dockTabIdForToolCall(callId));
    },
    [closeDockTab],
  );

  useEffect(() => {
    setPluginUiDockHandlers({
      openSidePanel: openToolUiTab,
      closeSidePanel: closeToolUiPanel,
    });
    return () => setPluginUiDockHandlers({});
  }, [openToolUiTab, closeToolUiPanel]);

  const composerSession = useMemo(
    () => sessions.find((session) => session.id === activeThreadId) ?? null,
    [sessions, activeThreadId],
  );

  const panelFilePaths = useMemo(() => {
    const fromTabs = openTabs
      .filter((tab) => tab.kind === "file")
      .map((tab) => ({
        path: tab.path,
        ...(tab.agentId ? { agentId: tab.agentId } : {}),
      }));
    const fromThread = (composerSession?.artifacts ?? []).map((item) => ({
      path: item.path,
      ...(item.agent_id ? { agentId: item.agent_id } : {}),
    }));
    return listDockFilePathsForTree(
      [...fromThread, ...fromTabs],
      resolvedAgentId,
    );
  }, [openTabs, resolvedAgentId, composerSession?.artifacts]);

  const dockAgentNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of agents) {
      if (a.agent_id) map[a.agent_id] = a.name || a.agent_id;
    }
    return map;
  }, [agents]);

  return {
    activeTabId,
    bridgeConnectionId,
    browserControlOwner,
    browserEnvironment,
    browserSessionId,
    browserSessionState,
    closeDockTab,
    closeToolUiPanel,
    commitPanelSize,
    composerSession,
    dockAddTab,
    dockAgentNameById,
    dockMode,
    dockOpen,
    dockPanelSizes,
    focusToolUiTab,
    handleDockClose,
    handleDockModeChange,
    handleToggleBrowserPanel,
    hasBrowserTool,
    openBrowserTab,
    openFileAt,
    openFileList,
    openGitHistoryTab,
    openGitTab,
    openKnowledgeCitation,
    openTabs,
    openToolUiTab,
    openTurnDiffTab,
    panelFilePaths,
    setDockActiveTab,
    setHasBrowserTool,
    toggleSidePanel,
    toggleTerminalPanel,
    toggleTrajectoryPanel,
    toggleWorkspacePanel,
  };
}
