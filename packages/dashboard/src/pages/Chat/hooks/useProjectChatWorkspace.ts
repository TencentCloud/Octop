import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import type { SetURLSearchParams } from "react-router-dom";
import { message as antMessage } from "@/utils/message";
import type { OctopAgent } from "@/context/AgentContext";
import {
  isAgentCompatibleWithWorkspace,
  resolveWorkspaceCapability,
  workspacesApi,
  type WorkspaceRecord,
} from "@/api/modules/workspaces";
import { pickExpertForWorkspace } from "@/layouts/ProjectWorkspaceLayout/projectStore";
import { WORKSPACE_CHANGED_EVENT } from "@/layouts/ProjectWorkspaceLayout/types";
import { isDraftExecutionThread } from "../localExecution";
import type { Session } from "./sessionModel";

interface UseProjectChatWorkspaceOptions {
  isProjectLayout: boolean;
  queryWorkspaceParam: string | null;
  activeAgent: OctopAgent | null;
  agents: OctopAgent[];
  resolvedAgentId: string | null | undefined;
  activeThreadId: string | null;
  sessions: Session[];
  setActiveAgent: (agentId: string) => void;
  setSearchParams: SetURLSearchParams;
  t: TFunction;
}

export function useProjectChatWorkspace({
  isProjectLayout,
  queryWorkspaceParam,
  activeAgent,
  agents,
  resolvedAgentId,
  activeThreadId,
  sessions,
  setActiveAgent,
  setSearchParams,
  t,
}: UseProjectChatWorkspaceOptions) {
  const [projectWorkspaces, setProjectWorkspaces] = useState<WorkspaceRecord[]>(
    [],
  );
  const [draftWorkspaceId, setDraftWorkspaceId] = useState<string | null>(
    queryWorkspaceParam || null,
  );
  const [workspaceEditorOpen, setWorkspaceEditorOpen] = useState(false);

  useEffect(() => {
    if (queryWorkspaceParam) {
      setDraftWorkspaceId(queryWorkspaceParam);
    }
  }, [queryWorkspaceParam]);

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
          "已切换到沙箱/远端专家，本次对话将使用其独立沙箱目录。",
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
      if (nextWorkspaceId) {
        const ws =
          projectWorkspaces.find((w) => w.workspace_id === nextWorkspaceId) ??
          null;
        if (ws) {
          const compat = activeAgent
            ? isAgentCompatibleWithWorkspace(activeAgent, ws.path)
            : { compatible: true };
          const shouldSwitchExpert =
            ws.default_agent_id &&
            agents.some(
              (a) =>
                a.agent_id === ws.default_agent_id &&
                a.state === "running" &&
                isAgentCompatibleWithWorkspace(a, ws.path).compatible,
            );
          if (shouldSwitchExpert && ws.default_agent_id) {
            setActiveAgent(ws.default_agent_id);
          } else if (!compat.compatible) {
            const picked = pickExpertForWorkspace(
              ws,
              agents,
              {},
              resolvedAgentId,
            );
            if (picked) setActiveAgent(picked);
          }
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
      activeAgent,
      agents,
      projectWorkspaces,
      resolvedAgentId,
      setActiveAgent,
      setSearchParams,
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
