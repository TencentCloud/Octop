import {
  isProjectRuntimeId,
  type WorkspaceThreadItem,
  type WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";

export type ActiveChatScope =
  | { kind: "workspace"; workspace: WorkspaceTreeItem }
  | { kind: "bot"; agentId: string; agent: OctopAgent | null }
  | { kind: "ungrouped" }
  | { kind: "none" };

export interface ResolveActiveChatScopeInput {
  queryWorkspaceId: string | null;
  routeScopeId: string | null;
  activeThreadId: string | null;
  workspaces: WorkspaceTreeItem[];
  agentThreads: Record<string, WorkspaceThreadItem[]>;
  ungroupedThreads: WorkspaceThreadItem[];
  agents: OctopAgent[];
  preferredWorkspaceId: string | null;
}

function findBotAgent(
  agents: OctopAgent[],
  agentId: string,
): OctopAgent | null {
  return (
    agents.find(
      (a) => !isProjectRuntimeId(a.agent_id) && a.agent_id === agentId,
    ) ?? null
  );
}

export function resolveActiveChatScope({
  queryWorkspaceId,
  routeScopeId,
  activeThreadId,
  workspaces,
  agentThreads,
  ungroupedThreads,
  agents,
  preferredWorkspaceId,
}: ResolveActiveChatScopeInput): ActiveChatScope {
  if (queryWorkspaceId) {
    const byQuery = workspaces.find((w) => w.workspace_id === queryWorkspaceId);
    if (byQuery) return { kind: "workspace", workspace: byQuery };
  }

  if (activeThreadId) {
    const ownerWs = workspaces.find((w) =>
      w.threads.some((th) => th.thread_id === activeThreadId),
    );
    if (ownerWs) return { kind: "workspace", workspace: ownerWs };

    if (ungroupedThreads.some((th) => th.thread_id === activeThreadId)) {
      return { kind: "ungrouped" };
    }

    for (const [botId, threads] of Object.entries(agentThreads)) {
      if (threads.some((th) => th.thread_id === activeThreadId)) {
        return {
          kind: "bot",
          agentId: botId,
          agent: findBotAgent(agents, botId),
        };
      }
    }
  }

  if (routeScopeId) {
    const byRoute = workspaces.find((w) => w.workspace_id === routeScopeId);
    if (byRoute) return { kind: "workspace", workspace: byRoute };
    if (isProjectRuntimeId(routeScopeId)) return { kind: "ungrouped" };
    return {
      kind: "bot",
      agentId: routeScopeId,
      agent: findBotAgent(agents, routeScopeId),
    };
  }

  if (preferredWorkspaceId) {
    const byPref = workspaces.find(
      (w) => w.workspace_id === preferredWorkspaceId,
    );
    if (byPref) return { kind: "workspace", workspace: byPref };
  }

  return { kind: "none" };
}

export function pickFallbackUngroupedAgentId(
  activeAgentId: string | null,
  agents: OctopAgent[],
): string | null {
  const botAgents = agents.filter((a) => !isProjectRuntimeId(a.agent_id));
  if (
    activeAgentId &&
    !isProjectRuntimeId(activeAgentId) &&
    (botAgents.length === 0 ||
      botAgents.some((a) => a.agent_id === activeAgentId))
  ) {
    return activeAgentId;
  }
  return (
    botAgents.find((a) => a.state === "running")?.agent_id ??
    botAgents[0]?.agent_id ??
    null
  );
}
