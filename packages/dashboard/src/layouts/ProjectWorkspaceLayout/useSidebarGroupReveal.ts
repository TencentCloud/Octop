import { useCallback, useEffect, useRef, useState } from "react";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";
import {
  listInputDraftKeys,
  onInputDraftChange,
} from "../../pages/Chat/hooks/chatStoreFocus";
import {
  computeGroupRowLimit,
  shouldRevealActiveThread,
  type GroupRowLimitResult,
} from "./groupRowLimit";

export interface UseSidebarGroupRevealOptions {
  workspaces: WorkspaceTreeItem[];
  botAgents: OctopAgent[];
  sortedWorkspaceThreadsById: Map<string, WorkspaceThreadItem[]>;
  sortedBotThreadsByAgent: Map<string, WorkspaceThreadItem[]>;
  filteredUngrouped: WorkspaceThreadItem[];
  activeThreadId: string | null;
  onlyActiveThreads: boolean;
  expandedIds: string[];
  expandedBotIds: string[];
  botsSectionExpanded: boolean;
  ungroupedExpanded: boolean;
  projectsSectionExpanded: boolean;
  onToggleExpand: (workspaceId: string) => void;
  onToggleBotExpand?: (agentId: string) => void;
  onToggleBotsSectionExpand?: () => void;
  onToggleUngroupedExpand: () => void;
  onToggleProjectsSectionExpand?: () => void;
}

export function useSidebarGroupReveal({
  workspaces,
  botAgents,
  sortedWorkspaceThreadsById,
  sortedBotThreadsByAgent,
  filteredUngrouped,
  activeThreadId,
  onlyActiveThreads,
  expandedIds,
  expandedBotIds,
  botsSectionExpanded,
  ungroupedExpanded,
  projectsSectionExpanded,
  onToggleExpand,
  onToggleBotExpand,
  onToggleBotsSectionExpand,
  onToggleUngroupedExpand,
  onToggleProjectsSectionExpand,
}: UseSidebarGroupRevealOptions) {
  const [draftKeys, setDraftKeys] = useState<Set<string>>(() =>
    listInputDraftKeys(),
  );
  const [expandedRevealGroups, setExpandedRevealGroups] = useState<
    Record<string, boolean>
  >({});
  const [collapsedActiveByGroup, setCollapsedActiveByGroup] = useState<
    Record<string, string>
  >({});
  const lastRevealedThreadIdRef = useRef<string | null>(null);

  useEffect(() => {
    return onInputDraftChange(() => {
      setDraftKeys(listInputDraftKeys());
    });
  }, []);

  const isPersistentKeep = useCallback(
    (thread: WorkspaceThreadItem) =>
      Boolean(
        thread.pinned ||
        thread.awaiting_user ||
        thread.turn_active ||
        draftKeys.has(`${thread.agent_id}:${thread.thread_id}`),
      ),
    [draftKeys],
  );

  const toggleGroupReveal = useCallback(
    (groupKey: string, activeInCollapsibleTail: boolean) => {
      setExpandedRevealGroups((prev) => {
        const nextExpanded = !prev[groupKey];
        setCollapsedActiveByGroup((prevCollapsed) => {
          if (nextExpanded) {
            if (!(groupKey in prevCollapsed)) return prevCollapsed;
            const next = { ...prevCollapsed };
            delete next[groupKey];
            return next;
          }
          if (activeInCollapsibleTail && activeThreadId) {
            return { ...prevCollapsed, [groupKey]: activeThreadId };
          }
          return prevCollapsed;
        });
        return { ...prev, [groupKey]: nextExpanded };
      });
    },
    [activeThreadId],
  );

  // FR-8: when navigating to a thread sitting in a collapsible tail, reveal
  // that group (and expand its parent group/section when currently collapsed).
  useEffect(() => {
    if (!activeThreadId) {
      lastRevealedThreadIdRef.current = null;
      return;
    }
    if (lastRevealedThreadIdRef.current === activeThreadId) return;

    const matchGroup = (
      groupKey: string,
      threads: WorkspaceThreadItem[],
      onEnsureParentExpanded: () => void,
    ): boolean => {
      if (!threads.some((th) => th.thread_id === activeThreadId)) return false;
      lastRevealedThreadIdRef.current = activeThreadId;
      const shouldReveal = shouldRevealActiveThread(threads, {
        filterActive: onlyActiveThreads,
        activeThreadId,
        getId: (th) => th.thread_id,
        isPersistentKeep,
      });
      if (shouldReveal) {
        setExpandedRevealGroups((prev) =>
          prev[groupKey] ? prev : { ...prev, [groupKey]: true },
        );
        setCollapsedActiveByGroup((prev) => {
          if (!(groupKey in prev)) return prev;
          const next = { ...prev };
          delete next[groupKey];
          return next;
        });
      }
      onEnsureParentExpanded();
      return true;
    };

    for (const ws of workspaces) {
      const threads = sortedWorkspaceThreadsById.get(ws.workspace_id) ?? [];
      if (
        matchGroup(`workspace:${ws.workspace_id}`, threads, () => {
          if (!projectsSectionExpanded) onToggleProjectsSectionExpand?.();
          if (!expandedIds.includes(ws.workspace_id)) {
            onToggleExpand(ws.workspace_id);
          }
        })
      ) {
        return;
      }
    }

    if (
      matchGroup("ungrouped", filteredUngrouped, () => {
        if (!projectsSectionExpanded) onToggleProjectsSectionExpand?.();
        if (!ungroupedExpanded) onToggleUngroupedExpand();
      })
    ) {
      return;
    }

    for (const agent of botAgents) {
      const threads = sortedBotThreadsByAgent.get(agent.agent_id) ?? [];
      if (
        matchGroup(`bot:${agent.agent_id}`, threads, () => {
          if (!botsSectionExpanded) onToggleBotsSectionExpand?.();
          if (!expandedBotIds.includes(agent.agent_id)) {
            onToggleBotExpand?.(agent.agent_id);
          }
        })
      ) {
        return;
      }
    }
  }, [
    activeThreadId,
    botAgents,
    botsSectionExpanded,
    expandedBotIds,
    expandedIds,
    filteredUngrouped,
    isPersistentKeep,
    onToggleBotExpand,
    onToggleBotsSectionExpand,
    onToggleExpand,
    onToggleProjectsSectionExpand,
    onToggleUngroupedExpand,
    onlyActiveThreads,
    projectsSectionExpanded,
    sortedBotThreadsByAgent,
    sortedWorkspaceThreadsById,
    ungroupedExpanded,
    workspaces,
  ]);

  const computeLimit = useCallback(
    (
      groupKey: string,
      threads: WorkspaceThreadItem[],
    ): GroupRowLimitResult<WorkspaceThreadItem> =>
      computeGroupRowLimit(threads, {
        filterActive: onlyActiveThreads,
        expanded: Boolean(expandedRevealGroups[groupKey]),
        ignoreActiveKeep:
          Boolean(activeThreadId) &&
          collapsedActiveByGroup[groupKey] === activeThreadId,
        activeThreadId,
        getId: (th) => th.thread_id,
        isPersistentKeep,
      }),
    [
      activeThreadId,
      collapsedActiveByGroup,
      expandedRevealGroups,
      isPersistentKeep,
      onlyActiveThreads,
    ],
  );

  return { computeLimit, toggleGroupReveal, draftKeys };
}
