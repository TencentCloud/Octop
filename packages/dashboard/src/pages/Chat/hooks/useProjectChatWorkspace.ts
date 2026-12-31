import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import type { NavigateFunction, SetURLSearchParams } from "react-router-dom";
import { message as antMessage } from "@/utils/message";
import type { OctopAgent } from "@/context/AgentContext";
import {
  resolveWorkspaceCapability,
  ungroupedRuntimeIdForUser,
  workspacesApi,
  type WorkspaceRecord,
} from "@/api/modules/workspaces";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { WORKSPACE_CHANGED_EVENT } from "@/layouts/ProjectWorkspaceLayout/types";
import { useProjectShell } from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import { isDraftExecutionThread } from "../localExecution";
import type { Session } from "./sessionModel";

interface UseProjectChatWorkspaceOptions {
  isProjectLayout: boolean;
  chatBasePath?: string;
  queryWorkspaceParam: string | null;
  activeAgent: OctopAgent | null;
  agents: OctopAgent[];
  resolvedAgentId: string | null | undefined;
  activeThreadId: string | null;
  sessions: Session[];
  setActiveAgent: (agentId: string) => void;
  navigate?: NavigateFunction;
  setSearchParams: SetURLSearchParams;
  t: TFunction;
}

export function useProjectChatWorkspace({
  isProjectLayout,
  chatBasePath = "/chat",
  queryWorkspaceParam,
  activeAgent,
  agents: _agents,
  resolvedAgentId,
  activeThreadId,
  sessions,
  setActiveAgent: _setActiveAgent,
  navigate,
  setSearchParams,
  t,
}: UseProjectChatWorkspaceOptions) {
  const user = useCurrentUser();
  const projectShell = useProjectShell();
  const setShellActiveWorkspaceId = projectShell?.onSetActiveWorkspaceId;
  const [projectWorkspaces, setProjectWorkspaces] = useState<WorkspaceRecord[]>(
    [],
  );
  const [draftWorkspaceId, setDraftWorkspaceId] = useState<string | null>(
    queryWorkspaceParam || null,
  );
  const [workspaceEditorOpen, setWorkspaceEditorOpen] = useState(false);

  useEffect(() => {
    if (!activeThreadId) {
      setDraftWorkspaceId(queryWorkspaceParam || null);
    } else if (queryWorkspaceParam) {
      setDraftWorkspaceId(queryWorkspaceParam);
    }
  }, [activeThreadId, queryWorkspaceParam]);

  useEffect(() => {
    if (!isProjectLayout && !queryWorkspaceParam) return;
    let cancelled = false;
    const loadWorkspaces = () => {
      void workspacesApi
        .list()
        .then((rows) => {
          if (!cancelled) setProjectWorkspaces(rows);
        })
        .catch(() => {
          /* ignore */
        });
    };
    loadWorkspaces();
    window.addEventListener(WORKSPACE_CHANGED_EVENT, loadWorkspaces);
    return () => {
      cancelled = true;
      window.removeEventListener(WORKSPACE_CHANGED_EVENT, loadWorkspaces);
    };
  }, [isProjectLayout, queryWorkspaceParam]);

  const activeCapability = useMemo(
    () => resolveWorkspaceCapability(activeAgent),
    [activeAgent],
  );
  const activeAgentSandboxIsolated =
    !activeCapability.supports_host_workspace ||
    activeCapability.mode === "sandbox_isolated";

  const prevSandboxCheckRef = useRef<{
    agentId: string | null | undefined;
    sandbox: boolean;
  }>({ agentId: resolvedAgentId, sandbox: activeAgentSandboxIsolated });
  useEffect(() => {
    const prev = prevSandboxCheckRef.current;
    prevSandboxCheckRef.current = {
      agentId: resolvedAgentId,
      sandbox: activeAgentSandboxIsolated,
    };
    if (
      prev.agentId !== resolvedAgentId &&
      activeAgentSandboxIsolated &&
      !activeThreadId &&
      draftWorkspaceId
    ) {
      setDraftWorkspaceId(null);
      antMessage.info(
        t(
          "project.picker.switchedToSandboxNotice",
          "已切换至独立环境专家，对话将使用其自身工作目录。",
        ),
      );
    }
  }, [
    activeAgentSandboxIsolated,
    activeThreadId,
    draftWorkspaceId,
    resolvedAgentId,
    t,
  ]);

  const threadBoundWorkspaceId = useMemo(() => {
    if (!activeThreadId || isDraftExecutionThread(activeThreadId)) return null;
    return sessions.find((s) => s.id === activeThreadId)?.workspaceId ?? null;
  }, [activeThreadId, sessions]);

  const effectiveWorkspaceId = activeAgentSandboxIsolated
    ? null
    : activeThreadId && !isDraftExecutionThread(activeThreadId)
      ? threadBoundWorkspaceId
      : draftWorkspaceId;

  const handleSelectWorkspace = useCallback(
    (nextWorkspaceId: string | null) => {
      setDraftWorkspaceId(nextWorkspaceId);
      setShellActiveWorkspaceId?.(nextWorkspaceId);
      if (nextWorkspaceId) {
        if (isProjectLayout && !activeThreadId && navigate) {
          navigate(`${chatBasePath}/${encodeURIComponent(nextWorkspaceId)}`, {
            replace: true,
            state: { newChat: true },
          });
          return;
        }
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("workspace", nextWorkspaceId);
            return next;
          },
          { replace: true },
        );
      } else {
        if (isProjectLayout && !activeThreadId && navigate) {
          const ungroupedId = ungroupedRuntimeIdForUser(user?.id);
          navigate(
            ungroupedId
              ? `${chatBasePath}/${encodeURIComponent(ungroupedId)}`
              : chatBasePath,
            {
              replace: true,
              state: { newChat: true },
            },
          );
          return;
        }
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.delete("workspace");
            return next;
          },
          { replace: true },
        );
      }
    },
    [
      activeThreadId,
      chatBasePath,
      isProjectLayout,
      navigate,
      setSearchParams,
      setShellActiveWorkspaceId,
      user?.id,
    ],
  );

  return {
    projectWorkspaces,
    draftWorkspaceId,
    setDraftWorkspaceId,
    workspaceEditorOpen,
    setWorkspaceEditorOpen,
    effectiveWorkspaceId,
    handleSelectWorkspace,
  };
}
