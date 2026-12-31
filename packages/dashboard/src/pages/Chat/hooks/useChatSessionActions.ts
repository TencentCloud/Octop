import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  CLASSIC_CHAT_BASE_PATH,
  SESSION_BASE_PATH,
  expertChatPath,
  projectPath,
  sessionPath,
} from "@/layouts/chatHistoryRail";
import {
  isProjectRuntimeId,
  isUngroupedRuntimeId,
} from "@/api/modules/workspaces";

function emptyChatPathForAgent(
  agentId: string | null | undefined,
  basePath: string,
): string {
  if (!agentId) return basePath;
  if (basePath === CLASSIC_CHAT_BASE_PATH) {
    return `${CLASSIC_CHAT_BASE_PATH}/${agentId}`;
  }
  if (isUngroupedRuntimeId(agentId)) return SESSION_BASE_PATH;
  if (isProjectRuntimeId(agentId)) return projectPath(agentId);
  return expertChatPath(agentId);
}

function sessionPathForAgent(
  agentId: string,
  tid: string,
  basePath: string,
): string {
  return basePath === CLASSIC_CHAT_BASE_PATH
    ? `${CLASSIC_CHAT_BASE_PATH}/${agentId}/${tid}`
    : sessionPath(tid);
}
import { octopThreadsApi } from "@/api/modules/octopThreads";
import * as chatStore from "./chatStore";
import { EMPTY_CHAT_SESSION_KEY } from "../constants";
import { pickPreferredSession, toSession, type Session } from "./useSessions";

interface UseChatSessionActionsParams {
  chatBasePath?: string;
  resolvedAgentId: string | null | undefined;
  newChatAgentId?: string | null;
  activeThreadId: string | null;
  sessions: Session[];
  isMobile: boolean;
  setActiveAgent: (id: string) => void;
  setSidebarOpen: (open: boolean) => void;
  setSelectedModel: (model: string | null) => void;
  setHasBrowserTool: (value: boolean) => void;
  deleteSession: (id: string, compact: boolean) => Promise<boolean | null>;
  clearMessages: () => void;
  resetNavForAgentSwitch: () => void;
  markInitialNavDone: (agentId: string) => void;
}

export function useChatSessionActions({
  chatBasePath = CLASSIC_CHAT_BASE_PATH,
  resolvedAgentId,
  newChatAgentId,
  activeThreadId,
  sessions,
  isMobile,
  setActiveAgent,
  setSidebarOpen,
  setSelectedModel,
  setHasBrowserTool,
  deleteSession,
  clearMessages,
  resetNavForAgentSwitch,
  markInitialNavDone,
}: UseChatSessionActionsParams) {
  const navigate = useNavigate();

  const handleNewChat = useCallback(() => {
    setSelectedModel(null);
    setHasBrowserTool(false);
    const agent = newChatAgentId ?? resolvedAgentId;
    if (!agent) return;
    navigate(emptyChatPathForAgent(agent, chatBasePath));
  }, [
    chatBasePath,
    navigate,
    newChatAgentId,
    resolvedAgentId,
    setSelectedModel,
    setHasBrowserTool,
  ]);

  /**
   * New chat with an arbitrary expert. Unlike {@link navigateToAgent} this stays
   * on the empty-chat view instead of jumping to that expert's latest thread.
   */
  const handleNewChatWithAgent = useCallback(
    (agentId: string) => {
      if (!agentId) return;
      setSelectedModel(null);
      setHasBrowserTool(false);
      if (agentId !== resolvedAgentId) {
        resetNavForAgentSwitch();
        setActiveAgent(agentId);
      }
      markInitialNavDone(agentId);
      navigate(emptyChatPathForAgent(agentId, chatBasePath));
      chatStore.clearMessages(EMPTY_CHAT_SESSION_KEY);
      if (isMobile) setSidebarOpen(false);
    },
    [
      chatBasePath,
      navigate,
      resolvedAgentId,
      isMobile,
      setActiveAgent,
      setSidebarOpen,
      setSelectedModel,
      setHasBrowserTool,
      resetNavForAgentSwitch,
      markInitialNavDone,
    ],
  );

  const handleSelectSession = useCallback(
    (id: string) => {
      const agent = resolvedAgentId;
      if (!agent) return;
      if (id === activeThreadId) return;
      setSelectedModel(null);
      void octopThreadsApi.rebind(agent, id).catch(() => {});
      navigate(sessionPathForAgent(agent, id, chatBasePath));
      if (isMobile) setSidebarOpen(false);
    },
    [
      chatBasePath,
      activeThreadId,
      navigate,
      isMobile,
      resolvedAgentId,
      setSidebarOpen,
      setSelectedModel,
    ],
  );

  const navigateToAgent = useCallback(
    (agentId: string) => {
      if (!agentId) return;
      resetNavForAgentSwitch();
      navigate(emptyChatPathForAgent(agentId, chatBasePath), { replace: true });
      setActiveAgent(agentId);
      // We land on the new-chat view, so only that session is stale here.
      // Clearing the thread we are leaving would drop an in-flight turn.
      chatStore.clearMessages(EMPTY_CHAT_SESSION_KEY);
      if (isMobile) setSidebarOpen(false);

      void (async () => {
        try {
          const rows = await octopThreadsApi.list(agentId);
          const preferred = pickPreferredSession(rows.map(toSession));
          if (preferred) {
            markInitialNavDone(agentId);
            void octopThreadsApi.rebind(agentId, preferred.id).catch(() => {});
            navigate(sessionPathForAgent(agentId, preferred.id, chatBasePath), {
              replace: true,
            });
          } else {
            markInitialNavDone(agentId);
          }
        } catch {
          /* initialNav effect picks thread once sessions load */
        }
      })();
    },
    [
      chatBasePath,
      setActiveAgent,
      navigate,
      isMobile,
      setSidebarOpen,
      resetNavForAgentSwitch,
      markInitialNavDone,
    ],
  );

  const handleDeleteSession = useCallback(
    async (id: string, compact: boolean) => {
      const deleted = await deleteSession(id, compact);
      if (deleted !== true) return deleted;
      const agent = resolvedAgentId;
      if (id === activeThreadId && agent) {
        const remaining = sessions.filter((s) => s.id !== id);
        const preferred = pickPreferredSession(remaining);
        if (preferred) {
          navigate(sessionPathForAgent(agent, preferred.id, chatBasePath), {
            replace: true,
          });
        } else {
          navigate(emptyChatPathForAgent(agent, chatBasePath), {
            replace: true,
          });
          clearMessages();
        }
      }
      return true;
    },
    [
      chatBasePath,
      activeThreadId,
      sessions,
      deleteSession,
      navigate,
      clearMessages,
      resolvedAgentId,
    ],
  );

  return {
    handleNewChat,
    handleNewChatWithAgent,
    handleSelectSession,
    navigateToAgent,
    handleDeleteSession,
  };
}
